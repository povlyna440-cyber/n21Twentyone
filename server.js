require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const multer = require("multer");
const cloudinary = require("cloudinary").v2;
const { CloudinaryStorage } = require("multer-storage-cloudinary");
const path = require("path");
const axios = require("axios");
const fs = require("fs");
const FormData = require("form-data");

const Product = require("./models/Product");
const Order = require("./models/Order");

const app = express();

// ===== CREATE FOLDERS =====
["uploads", "public", "admin"].forEach((folder) => {
  if (!fs.existsSync(folder)) {
    fs.mkdirSync(folder);
  }
});

// ===== MIDDLEWARE =====
app.use(cors());
app.use(express.json());
app.use("/uploads", express.static(path.join(__dirname, "uploads")));
app.use(express.static(path.join(__dirname, "public")));
app.get("/tracking.html", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "tracking.html"));
});

// ===== MONGODB =====
mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log("MongoDB Connected"))
  .catch((err) => console.log("MongoDB Error:", err));

// ===== CLOUDINARY =====
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

const imageFileFilter = (req, file, cb) => {
  const allowed = [
    "image/jpeg",
    "image/png",
    "image/jpg",
    "image/webp",
    "image/gif"
  ];

  if (allowed.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error("Only images allowed: JPG, PNG, WEBP, GIF"), false);
  }
};

// Product images: save to Cloudinary
const productStorage = new CloudinaryStorage({
  cloudinary,
  params: {
    folder: "shop-products",
    allowed_formats: ["jpg", "jpeg", "png", "webp", "gif"]
  }
});

const productUpload = multer({
  storage: productStorage,
  fileFilter: imageFileFilter
});

// Payment slip: keep local for Telegram sendPhoto
const localStorage = multer.diskStorage({
  destination: "uploads/",
  filename: (req, file, cb) => {
    const safeName = file.originalname.replace(/\s+/g, "-");
    cb(null, Date.now() + "-" + safeName);
  }
});

const upload = multer({
  storage: localStorage,
  fileFilter: imageFileFilter
});

// ===== HELPERS =====
function parseList(value) {
  if (Array.isArray(value)) return value;

  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function toBool(value) {
  return value === true || value === "true" || value === "on" || value === "1";
}

function productPayload(body, images) {
  const data = {
    name: body.name || "",
    name_en: body.name_en || "",
    name_kh: body.name_kh || "",
    code: body.code || "",

    price: Number(body.price || 0),
    oldPrice: Number(body.oldPrice || 0),
    discountPercent: Number(body.discountPercent || 0),

    stock: Number(body.stock || 0),
    category: body.category || "",
    status: body.status || "active",
    deliveryFee: Number(body.deliveryFee || 0),
    deliveryType: body.deliveryType || "paid",

    colors: parseList(body.colors),
    options: parseList(body.options),
    description: body.description || "",
    isPreOrder: toBool(body.isPreOrder)
  };

  if (images) {
    data.images = images;
  }

  return data;
}

// ===== CREATE PRODUCT =====
app.post("/api/products", productUpload.array("images", 10), async (req, res) => {
  try {
    if (!req.body.name) {
      return res.status(400).json({ error: "Product name is required" });
    }

    if (!req.body.price) {
      return res.status(400).json({ error: "Product price is required" });
    }

    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: "No image uploaded" });
    }

    const images = req.files.map((file) => file.path);
    const product = await Product.create(productPayload(req.body, images));

    res.json(product);
  } catch (err) {
    console.log("Create Product Error:", err);
    res.status(500).json({ error: "Create product failed" });
  }
});

// ===== UPDATE PRODUCT =====
app.put("/api/products/:id", productUpload.array("images", 10), async (req, res) => {
  try {
    const oldProduct = await Product.findById(req.params.id);

    if (!oldProduct) {
      return res.status(404).json({ error: "Product not found" });
    }

    const images =
      req.files && req.files.length > 0
        ? req.files.map((file) => file.path)
        : oldProduct.images;

    const updated = await Product.findByIdAndUpdate(
      req.params.id,
      productPayload(req.body, images),
      { new: true }
    );

    res.json(updated);
  } catch (err) {
    console.log("Update Product Error:", err);
    res.status(500).json({ error: "Update product failed" });
  }
});
app.put("/api/admin/orders/:id", async(req,res)=>{

  try{

    const order = await Order.findByIdAndUpdate(
      req.params.id,
      {
        status:req.body.status
      },
      {
        new:true
      }
    );

    res.json(order);

  }catch(err){

    res.status(500).json({
      error:"Update failed"
    });

  }

});
// ===== GET PRODUCTS =====
// Return real MongoDB products with valid ObjectId
app.get("/api/products", async (req, res) => {
  try {
    const products = await Product.find({
      status: { $ne: "inactive" }
    })
      .sort({ createdAt: -1 })
      .lean();

    res.json(products);

  } catch (err) {
    console.error("Get Products Error:", err);

    res.status(500).json({
      error: "Get products failed"
    });
  }
});
// ===== DELETE PRODUCT =====
app.delete("/api/products/:id", async (req, res) => {
  try {
    await Product.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.log("Delete Product Error:", err);
    res.status(500).json({ error: "Delete product failed" });
  }
});

// ===== CREATE ORDER + TELEGRAM =====
app.post("/api/order", upload.single("slip"), async (req, res) => {
  try {
    const cart = JSON.parse(req.body.cart || "[]");

   if (!req.body.name || !req.body.phone || (!req.body.address && !req.body.location)) {
  return res.status(400).json({ error: "Name, phone and address or location are required" });
}

    if (!Array.isArray(cart) || cart.length === 0) {
      return res.status(400).json({ error: "Cart is empty" });
    }

    // បូក qty តាម product id ដើម្បីកុំឱ្យ product ដូចគ្នា check stock ខុស
    const qtyByProduct = {};

    cart.forEach((item) => {
      const id = item._id;
      const qty = Number(item.qty || item.quantity || 1);

      if (!id) return;
      qtyByProduct[id] = (qtyByProduct[id] || 0) + qty;
    });

    // Check stock មុន create order / មុនកាត់ stock
    for (const productId of Object.keys(qtyByProduct)) {
      const product = await Product.findById(productId);

      if (!product) {
        return res.status(400).json({ error: "Product not found" });
      }

      if (Number(product.stock || 0) < qtyByProduct[productId]) {
        return res.status(400).json({
          error: `${product.name} is out of stock`
        });
      }
    }
   const total = cart.reduce((sum, p) => {
  const qty = Number(p.qty || p.quantity || 1);
  const price = Number(p.price || 0);
  const deliveryFee =
    p.deliveryType === "free"
      ? 0
      : Number(p.deliveryFee || p.delivery || p.shippingFee || 0);

  return sum + (price * qty) + deliveryFee;
}, 0);

const order = await Order.create({
  name: req.body.name,
  phone: String(req.body.phone || "")
  .replace(/\D/g,""),
  address: req.body.address || req.body.location || "",
  cart,
  total,
  slip: req.file ? "/uploads/" + req.file.filename : ""
});
    const TOKEN = process.env.TG_TOKEN;
    const CHAT_ID = process.env.TG_CHAT_ID;

if (TOKEN && CHAT_ID) {
  let text = "🛒 NEW ORDER\n\n";
  let total = 0;

  cart.forEach((p, i) => {
    const qty = Number(p.qty || p.quantity || 1);
    const price = Number(p.price || 0);
    const deliveryFee =
      p.deliveryType === "free"
        ? 0
        : Number(p.deliveryFee || p.delivery || p.shippingFee || 0);

    const itemTotal = Number(p.itemTotal || ((price * qty) + deliveryFee));
    const option = p.selectedOption || p.option || p.color || "";
    const note = p.note || "";
    const name = p.name_en || p.name || p.name_kh || "Product";

    text += `${i + 1}. ${name} x ${qty} - $${(price * qty).toFixed(2)}\n`;

    if (option) {
      text += `Color/Option: ${option}\n`;
    }

    if (note) {
      text += `Note: ${note}\n`;
    }

    if (deliveryFee > 0) {
      text += `Delivery: $${deliveryFee.toFixed(2)}\n`;
    }

    text += `Item Total: $${itemTotal.toFixed(2)}\n\n`;

    total += itemTotal;
  });

  text += "━━━━━━━━━━━━━━";
  text += `\n💰 Total: $${total.toFixed(2)}`;
  text += `\n👤 Name: ${req.body.name}`;
  text += `\n📞 Phone: ${req.body.phone}`;
const address = req.body.address || "";
const location = req.body.location || "";

if (address && address !== location) {
  text += `\n📍 Address: ${address}`;
}

if (location) {
  text += `\n🗺 Location: ${location}`;
}

  text += `\n🧾 Order ID: ${order._id}`;

  await axios.post(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
    chat_id: CHAT_ID,
    text
  });
  for (const [i,p] of cart.entries()) {

const productImage =
  p.cartImage?.startsWith("http")
    ? p.cartImage
    : p.selectedImage?.startsWith("http")
    ? p.selectedImage
    : p.images?.[0]?.startsWith("http")
    ? p.images[0]
    : "";
  if(productImage){

    try{

      await axios.post(
        `https://api.telegram.org/bot${TOKEN}/sendPhoto`,
        {
          chat_id: CHAT_ID,
          photo: productImage,
        }
      );

    }catch(err){

      console.log(
        "Send product image failed",
        err.message
      );

    }

  }

}
  if (req.file) {
    const slipForm = new FormData();

    slipForm.append("chat_id", CHAT_ID);
    slipForm.append(
      "photo",
      fs.createReadStream(path.join(__dirname, "uploads", req.file.filename))
    );
    slipForm.append("caption", "📸 Payment Slip");

    await axios.post(
      `https://api.telegram.org/bot${TOKEN}/sendPhoto`,
      slipForm,
      { headers: slipForm.getHeaders() }
    );
  }
}

    // Inventory is deducted only after payment verification.

    res.json({
      success: true,
      order
    });
  } catch (err) {
    console.log("Order Error:", err.response?.data || err.message);
    res.status(500).json({ error: err.response?.data?.description || err.message || "Order failed" });
  }
});
// ===== TRACK ORDER BY PHONE =====
app.get("/api/orders", async (req, res) => {
  try {
    const phone = String(req.query.phone || "").trim();

    if (!phone) {
      return res.status(400).json({ error: "Phone is required" });
    }

    const normalizedPhone = phone.replace(/\D/g, "");

    const orders = await Order.find({
  phone: normalizedPhone
})
.sort({ createdAt: -1 });

    res.json(orders);
  } catch (err) {
    console.log("Track Order Error:", err.message);
    res.status(500).json({ error: "Get orders failed" });
  }
});
// ===== ADMIN ORDER HISTORY =====
app.get("/api/admin/orders", async (req, res) => {
  try {
    const orders = await Order.find().sort({ createdAt: -1 });
    res.json(orders);
  } catch (err) {
    console.log("Admin Orders Error:", err.message);
    res.status(500).json({ error: "Get orders failed" });
  }
});
// ===== DELETE ONE ORDER =====
app.delete("/api/admin/orders/:id", async (req, res) => {
  try {
    await Order.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    console.log("Delete Order Error:", err.message);
    res.status(500).json({ error: "Delete order failed" });
  }
});

// ===== DELETE ALL ORDERS =====
app.delete("/api/admin/orders", async (req, res) => {
  try {
    await Order.deleteMany({});
    res.json({ success: true });
  } catch (err) {
    console.log("Delete All Orders Error:", err.message);
    res.status(500).json({ error: "Delete all orders failed" });
  }
});

// ===== ADMIN STATIC =====
app.use("/admin", express.static(path.join(__dirname, "admin")));
const crypto = require("crypto");
function abaTime(){const d=new Date();return d.getUTCFullYear()+String(d.getUTCMonth()+1).padStart(2,"0")+String(d.getUTCDate()).padStart(2,"0")+String(d.getUTCHours()).padStart(2,"0")+String(d.getUTCMinutes()).padStart(2,"0")+String(d.getUTCSeconds()).padStart(2,"0")}
function abaHash(value,key){return crypto.createHmac("sha512",key).update(value,"utf8").digest("base64")}
function abaCfg(){const c={merchant:process.env.ABA_MERCHANT_ID,key:process.env.ABA_API_KEY,base:(process.env.ABA_BASE_URL||"https://checkout-sandbox.payway.com.kh").replace(/\/$/,""),template:process.env.ABA_QR_IMAGE_TEMPLATE};if(!c.merchant||!c.key||!c.template)throw Error("Set ABA_MERCHANT_ID, ABA_API_KEY and ABA_QR_IMAGE_TEMPLATE in .env");return c}
async function trustedCart(cart){if(!Array.isArray(cart)||!cart.length)throw Error("Cart is empty");const q=new Map();for(const x of cart){const id=String(x._id||x.productId||""),n=Number(x.qty||x.quantity||1);if(!mongoose.isValidObjectId(id)||!Number.isInteger(n)||n<1||n>99)throw Error("Invalid cart item");q.set(id,(q.get(id)||0)+n)}let rows=[],total=0;for(const [id,n] of q){const p=await Product.findById(id);if(!p||p.status==="inactive")throw Error("Product unavailable");if(Number(p.stock||0)<n)throw Error(`${p.name} is out of stock`);const price=Number(p.price||0),delivery=p.deliveryType==="free"?0:Number(p.deliveryFee||0);rows.push({_id:String(p._id),name:p.name_en||p.name,qty:n,price,deliveryFee:delivery});total+=price*n+delivery}return{rows,total:Number(total.toFixed(2))}}
app.post("/api/payway/create",async(req,res)=>{try{const {name,phone,address,cart}=req.body||{};if(!name||!phone||!address)return res.status(400).json({error:"Name, phone and delivery address are required"});const trusted=await trustedCart(cart),cfg=abaCfg(),order=await Order.create({name:String(name).trim(),phone:String(phone).replace(/\D/g,""),address:String(address).trim(),cart:trusted.rows,total:trusted.total,status:"pending",paymentMethod:"ABA_KHQR",paymentStatus:"pending"});const req_time=abaTime(),tran_id=("N21"+Date.now().toString(36)+crypto.randomBytes(3).toString("hex")).slice(0,20),first_name=String(name).trim().split(/\s+/)[0].slice(0,20),last_name=String(name).trim().split(/\s+/).slice(1).join(" ").slice(0,20),currency=(process.env.ABA_CURRENCY||"USD").toUpperCase(),purchase_type="purchase",payment_option="abapay_khqr",lifetime=Number(process.env.ABA_QR_LIFETIME||15),callback_url=Buffer.from(process.env.ABA_CALLBACK_URL||`${req.protocol}://${req.get("host")}/api/payway/callback`).toString("base64"),items=Buffer.from(JSON.stringify(trusted.rows.map(x=>({name:x.name,quantity:x.qty,price:x.price})))).toString("base64"),template=cfg.template;
const hashBase=req_time+cfg.merchant+tran_id+trusted.total.toFixed(2)+items+first_name+last_name+""+String(phone).slice(0,20)+purchase_type+payment_option+callback_url+""+currency+""+""+""+""+lifetime+template+""+""+"checkout_qr_url";
const payload={req_time,merchant_id:cfg.merchant,tran_id,first_name,last_name,phone:String(phone).slice(0,20),amount:trusted.total.toFixed(2),currency,purchase_type,payment_option,items,callback_url,lifetime,qr_image_template:template,extra_response_fields:["checkout_qr_url"],hash:abaHash(hashBase,cfg.key)};
const result=await axios.post(`${cfg.base}/api/payment-gateway/v1/payments/generate-qr`,payload,{headers:{"Content-Type":"application/json"},timeout:20000}),data=result.data||{},url=data.checkout_qr_url||data.checkoutQrUrl;if(!url||String(data.status?.code??"0")!=="0"){order.paymentStatus="failed";await order.save();return res.status(502).json({error:data.status?.message||"ABA did not return checkout_qr_url"})}order.paymentTranId=tran_id;await order.save();res.json({success:true,orderId:String(order._id),tranId:tran_id,amount:trusted.total,currency,checkoutQrUrl:url})}catch(e){console.error("ABA QR create:",e.response?.data||e.message);res.status(400).json({error:e.response?.data?.description||e.message||"ABA payment setup failed"})}});
async function checkAba(tran){const order=await Order.findOne({paymentTranId:tran});if(!order||order.paymentStatus==="paid")return order;const c=abaCfg(),req_time=abaTime(),hash=abaHash(req_time+c.merchant+tran,c.key),r=await axios.post(`${c.base}/api/payment-gateway/v1/payments/check-transaction-2`,{req_time,merchant_id:c.merchant,tran_id:tran,hash},{headers:{"Content-Type":"application/json"},timeout:15000}),d=r.data||{},st=String(d.status??d.transaction_status??d.data?.status??"").toLowerCase();if(["0","success","paid","completed"].includes(st)){order.paymentStatus="paid";order.status="paid";order.paymentReference=String(d.apv||d.bank_ref||"");await order.save();if(!order.stockDeducted){for(const x of order.cart)await Product.findByIdAndUpdate(x._id,{$inc:{stock:-Number(x.qty||1)}});order.stockDeducted=true;await order.save()}}else if(["1","failed","fail","cancelled","canceled","expired"].includes(st)){order.paymentStatus="failed";order.status="payment_failed";await order.save()}return order}
app.post("/api/payway/callback",async(req,res)=>{try{const t=String(req.body?.tran_id||req.body?.tranId||"");if(t)await checkAba(t);res.status(200).send("OK")}catch(e){console.error("ABA callback:",e.message);res.status(200).send("RECEIVED")}});
app.get("/api/payway/status/:id",async(req,res)=>{try{let o=await Order.findById(req.params.id);if(!o)return res.status(404).json({error:"Order not found"});if(o.paymentStatus!=="paid"&&o.paymentTranId){try{await checkAba(o.paymentTranId)}catch(e){console.warn("ABA status pending:",e.response?.data||e.message)}}o=await Order.findById(req.params.id).select("status paymentStatus total paymentReference");res.json({status:o.paymentStatus||"pending",orderStatus:o.status,amount:o.total,reference:o.paymentReference||""})}catch(e){res.status(500).json({error:"Could not check payment status"})}});
// ===== START =====
const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log("Server running: http://localhost:" + PORT);
});