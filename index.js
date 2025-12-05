import express from "express";
import mongoose from "mongoose";
import dotenv from "dotenv";
import cors from "cors";
import path from "path";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { fileURLToPath } from "url";
import multer from "multer";
import { v2 as cloudinary } from "cloudinary";
import { CloudinaryStorage } from "multer-storage-cloudinary";

dotenv.config();

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(".", { index: false }));

// Cloudinary configuration
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// Multer configuration for Cloudinary
const storage = new CloudinaryStorage({
  cloudinary: cloudinary,
  params: {
    folder: "products",
    allowed_formats: ["jpg", "jpeg", "png", "webp"],
    transformation: [{ width: 800, height: 800, crop: "limit" }],
  },
});

// Multer configuration for Cloudinary - QR Codes
const qrStorage = new CloudinaryStorage({
  cloudinary: cloudinary,
  params: {
    folder: "qr-codes",
    allowed_formats: ["jpg", "jpeg", "png", "webp"],
    transformation: [{ width: 500, height: 500, crop: "limit" }],
  },
});

const upload = multer({ storage: storage });
const uploadQR = multer({ storage: qrStorage });

const JWT_SECRET = process.env.JWT_SECRET || "change-me-in-env";
if (!process.env.JWT_SECRET) {
  console.warn(
    "⚠️ Chưa cấu hình JWT_SECRET trong file .env. Hệ thống sẽ dùng chuỗi mặc định, vui lòng cập nhật sớm để đảm bảo bảo mật."
  );
}

const SALT_ROUNDS = 10;

const mongoUri = process.env.MONGODB_URI;
if (!mongoUri) {
  console.error("⚠️ Thiếu biến môi trường MONGODB_URI trong file .env");
  process.exit(1);
}

// 🧩 Kết nối MongoDB (tối ưu cho serverless/Vercel)
const mongooseOptions = {
  serverSelectionTimeoutMS: 5000, // Timeout sau 5 giây
  socketTimeoutMS: 45000, // Socket timeout 45 giây
  connectTimeoutMS: 30000, // Connection timeout 30 giây
  maxPoolSize: 10, // Giới hạn connection pool
  minPoolSize: 1,
  maxIdleTimeMS: 30000,
  retryWrites: true,
  w: 'majority',
};

// Kết nối MongoDB với error handling tốt hơn
mongoose
  .connect(mongoUri, mongooseOptions)
  .then(() => {
    console.log("✅ Connected to MongoDB");
    // Kiểm tra connection state
    console.log("MongoDB connection state:", mongoose.connection.readyState);
  })
  .catch((err) => {
    console.error("❌ MongoDB connection error:", err);
    console.error("MongoDB URI (first 20 chars):", mongoUri?.substring(0, 20));
    // Không exit process trên Vercel, để function có thể retry
    if (process.env.NODE_ENV !== "production") {
      console.warn("⚠️ Continuing without MongoDB connection (development mode)");
    }
  });

// Xử lý connection events
mongoose.connection.on('connected', () => {
  console.log('✅ Mongoose connected to MongoDB');
});

mongoose.connection.on('error', (err) => {
  console.error('❌ Mongoose connection error:', err);
});

mongoose.connection.on('disconnected', () => {
  console.warn('⚠️ Mongoose disconnected from MongoDB');
});

// Đảm bảo connection được đóng khi process kết thúc (quan trọng cho serverless)
if (typeof process !== 'undefined') {
  process.on('SIGINT', async () => {
    await mongoose.connection.close();
    console.log('MongoDB connection closed through app termination');
    process.exit(0);
  });
}

// 🧱 Schema & Model
const productSchema = new mongoose.Schema(
  {
  productName: { type: String, required: true },
  price: { type: Number, required: true },
  color: { type: String, required: true },
    description: { type: String, default: "" },
    quantity: { type: Number, default: 0, min: 0 },
    category: { type: String, default: "" },
    imageUrl: { type: String, default: "" },
  },
  { timestamps: true }
);

const adminSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    role: { type: String, enum: ["admin", "superadmin", "employee"], default: "employee" },
  },
  { timestamps: true }
);

// Specify collection name explicitly để tránh lỗi khi database có collection name khác
const Product = mongoose.model("Product", productSchema, "products");
const Admin = mongoose.model("Admin", adminSchema, "admins");

const sanitizeAdmin = (adminDoc) => ({
  id: adminDoc._id,
  fullName: adminDoc.fullName,
  email: adminDoc.email,
  role: adminDoc.role,
  createdAt: adminDoc.createdAt,
});

const generateToken = (adminId) =>
  jwt.sign({ id: adminId }, JWT_SECRET, { expiresIn: "7d" });

const authMiddleware = async (req, res, next) => {
  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    return res
      .status(401)
      .json({ message: "Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại." });
  }

  const token = authHeader.replace("Bearer ", "");

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const admin = await Admin.findById(payload.id);
    if (!admin) {
      return res.status(401).json({ message: "Người dùng không tồn tại." });
    }
    req.adminId = payload.id;
    req.userRole = admin.role || "employee"; // Lưu role vào request, mặc định là employee nếu không có
    console.log(`✅ User authenticated: ${admin.email}, Role: ${req.userRole}`);
    next();
  } catch (err) {
    console.error("❌ Auth middleware error:", err);
    return res
      .status(401)
      .json({ message: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại." });
  }
};

// Middleware phân quyền: Chỉ Manager (admin/superadmin) mới được truy cập
const managerMiddleware = (req, res, next) => {
  // Kiểm tra nếu userRole không được set (có thể do lỗi trong authMiddleware)
  if (!req.userRole) {
    console.error("⚠️ req.userRole không được set. Có thể do lỗi trong authMiddleware.");
    return res.status(500).json({ 
      message: "Lỗi xác thực. Vui lòng đăng nhập lại." 
    });
  }
  
  // Chỉ cho phép admin và superadmin, chặn tất cả các role khác (bao gồm employee)
  if (req.userRole !== "admin" && req.userRole !== "superadmin") {
    console.log(`⚠️ Access denied. User role: ${req.userRole}`);
    return res.status(403).json({ 
      message: "Bạn không có quyền truy cập chức năng này. Chỉ Manager mới có quyền." 
    });
  }
  
  // Cho phép admin và superadmin tiếp tục
  next();
};

// Middleware phân quyền: Chỉ Employee mới được truy cập
const employeeMiddleware = (req, res, next) => {
  if (req.userRole !== "employee") {
    return res.status(403).json({ 
      message: "Chức năng này chỉ dành cho nhân viên kho." 
    });
  }
  next();
};

// 🔐 Auth routes
app.post("/auth/register", async (req, res) => {
  try {
    const { fullName, email, password, role } = req.body;

    if (!fullName || !email || !password) {
      return res
        .status(400)
        .json({ message: "Vui lòng nhập đầy đủ họ tên, email và mật khẩu." });
    }

    // Validate role
    const validRoles = ["admin", "superadmin", "employee"];
    const selectedRole = role && validRoles.includes(role) ? role : "employee";

    const normalizedEmail = email.toLowerCase().trim();

    const existingAdmin = await Admin.findOne({ email: normalizedEmail });
    if (existingAdmin) {
      return res
        .status(409)
        .json({ message: "Email đã được sử dụng. Vui lòng chọn email khác." });
    }

    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);
    const admin = await Admin.create({
      fullName: fullName.trim(),
      email: normalizedEmail,
      password: hashedPassword,
      role: selectedRole,
    });

    const token = generateToken(admin._id);

    res.status(201).json({
      message: "Đăng ký thành công!",
      admin: sanitizeAdmin(admin),
      token,
    });
  } catch (err) {
    console.error("❌ Lỗi đăng ký admin:", err);
    res.status(500).json({ message: "Lỗi server khi đăng ký tài khoản." });
  }
});

// Helper function để đảm bảo MongoDB connection sẵn sàng
async function ensureMongoConnection() {
  if (mongoose.connection.readyState === 1) {
    return true; // Đã connected
  }
  
  if (mongoose.connection.readyState === 0) {
    // Chưa connected, thử kết nối lại
    try {
      await mongoose.connect(process.env.MONGODB_URI, {
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 45000,
        connectTimeoutMS: 30000,
        maxPoolSize: 10,
        minPoolSize: 1,
      });
      return true;
    } catch (err) {
      console.error("❌ Failed to reconnect to MongoDB:", err);
      return false;
    }
  }
  
  // Đang connecting (readyState = 2) hoặc disconnecting (readyState = 3)
  // Đợi một chút rồi kiểm tra lại
  return new Promise((resolve) => {
    const checkConnection = () => {
      if (mongoose.connection.readyState === 1) {
        resolve(true);
      } else if (mongoose.connection.readyState === 0) {
        // Disconnected, thử reconnect
        mongoose.connect(process.env.MONGODB_URI, {
          serverSelectionTimeoutMS: 5000,
          socketTimeoutMS: 45000,
          connectTimeoutMS: 30000,
        }).then(() => resolve(true)).catch(() => resolve(false));
      } else {
        // Đang connecting, đợi thêm
        setTimeout(checkConnection, 100);
      }
    };
    setTimeout(checkConnection, 100);
  });
}

app.post("/auth/login", async (req, res) => {
  try {
    // Đảm bảo MongoDB connection sẵn sàng
    const isConnected = await ensureMongoConnection();
    if (!isConnected) {
      return res.status(503).json({ 
        message: "Không thể kết nối đến database. Vui lòng thử lại sau." 
      });
    }

    const { email, password } = req.body;

    if (!email || !password) {
      return res
        .status(400)
        .json({ message: "Vui lòng nhập email và mật khẩu." });
    }

    const normalizedEmail = email.toLowerCase().trim();
    const admin = await Admin.findOne({ email: normalizedEmail });

    if (!admin) {
      return res.status(401).json({ message: "Email hoặc mật khẩu không đúng." });
    }

    const isMatch = await bcrypt.compare(password, admin.password);
    if (!isMatch) {
      return res.status(401).json({ message: "Email hoặc mật khẩu không đúng." });
    }

    const token = generateToken(admin._id);
    res.json({
      message: "Đăng nhập thành công!",
      admin: sanitizeAdmin(admin),
      token,
    });
  } catch (err) {
    console.error("❌ Lỗi đăng nhập:", err);
    res.status(500).json({ message: "Lỗi server khi đăng nhập." });
  }
});

// 1️⃣ Thêm sản phẩm mới (Chỉ Manager)
app.post("/add", authMiddleware, managerMiddleware, async (req, res) => {
  try {
    const { productName, price, color, description, quantity } = req.body;

    // Validation: Tên sản phẩm không để trống
    if (!productName || typeof productName !== "string" || productName.trim().length === 0) {
      return res
        .status(400)
        .json({ message: "Tên sản phẩm không được để trống." });
    }

    // Validation: Giá phải là số và lớn hơn 0
    if (price === undefined || price === null || isNaN(Number(price)) || Number(price) <= 0) {
      return res
        .status(400)
        .json({ message: "Giá sản phẩm phải là số và lớn hơn 0." });
    }

    // Validation: Màu sắc không để trống
    if (!color || typeof color !== "string" || color.trim().length === 0) {
      return res
        .status(400)
        .json({ message: "Màu sắc không được để trống." });
    }

    // Validation: Kiểm tra trùng tên sản phẩm (không phân biệt hoa thường)
    const trimmedProductName = productName.trim();
    const existingProduct = await Product.findOne({
      productName: { $regex: new RegExp(`^${trimmedProductName}$`, "i") },
    });

    if (existingProduct) {
      return res
        .status(400)
        .json({ message: "Tên sản phẩm đã tồn tại. Vui lòng chọn tên khác." });
    }

    const newProduct = new Product({
      productName: trimmedProductName,
      price: Number(price),
      color: color.trim(),
      description: description || "",
      quantity: quantity || 0,
      category: req.body.category ? req.body.category.trim() : "",
      imageUrl: req.body.imageUrl || "",
    });
    const savedProduct = await newProduct.save();

    console.log("✅ Đã thêm sản phẩm:", savedProduct);
    res.status(201).json({
      message: "✅ Thêm sản phẩm thành công!",
      product: savedProduct,
    });
  } catch (err) {
    console.error("❌ Lỗi khi thêm sản phẩm:", err);
    
    // Xử lý lỗi duplicate từ MongoDB (nếu có unique index)
    if (err.code === 11000) {
      return res
        .status(400)
        .json({ message: "Tên sản phẩm đã tồn tại. Vui lòng chọn tên khác." });
    }
    
    res.status(500).json({ message: "Lỗi server khi thêm sản phẩm." });
  }
});

// 2️⃣ Tìm kiếm sản phẩm nâng cao
app.get("/search", authMiddleware, async (req, res) => {
  try {
    const { name, minPrice, maxPrice, description, category } = req.query;
    
    // Xây dựng query động
    const query = {};
    
    // Tìm theo tên sản phẩm
    if (name && name.trim()) {
      query.productName = { $regex: name.trim(), $options: "i" };
    }
    
    // Tìm theo khoảng giá
    if (minPrice || maxPrice) {
      query.price = {};
      if (minPrice && !isNaN(Number(minPrice))) {
        query.price.$gte = Number(minPrice);
      }
      if (maxPrice && !isNaN(Number(maxPrice))) {
        query.price.$lte = Number(maxPrice);
      }
    }
    
    // Tìm theo từ khóa trong mô tả
    if (description && description.trim()) {
      query.description = { $regex: description.trim(), $options: "i" };
    }
    
    // Tìm theo category
    if (category && category.trim()) {
      query.category = { $regex: category.trim(), $options: "i" };
    }
    
    const products = await Product.find(query);
    res.json(products);
  } catch (err) {
    console.error("❌ Lỗi khi tìm kiếm:", err);
    res.status(500).json({ message: "Lỗi server khi tìm kiếm sản phẩm." });
  }
});

// Upload ảnh lên Cloudinary (Chỉ Manager)
app.post("/upload", authMiddleware, managerMiddleware, upload.single("image"), async (req, res) => {
  try {
    // Kiểm tra cấu hình Cloudinary
    if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
      console.error("❌ Thiếu cấu hình Cloudinary trong file .env");
      return res.status(500).json({ 
        message: "Chưa cấu hình Cloudinary. Vui lòng thêm CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, và CLOUDINARY_API_SECRET vào file .env" 
      });
    }

    if (!req.file) {
      return res.status(400).json({ message: "Không có file ảnh được upload." });
    }

    if (!req.file.path) {
      return res.status(500).json({ message: "Upload ảnh thất bại. Không nhận được URL từ Cloudinary." });
    }

    res.json({
      message: "Upload ảnh thành công!",
      imageUrl: req.file.path,
    });
  } catch (err) {
    console.error("❌ Lỗi khi upload ảnh:", err);
    res.status(500).json({ 
      message: "Lỗi server khi upload ảnh: " + (err.message || "Vui lòng kiểm tra cấu hình Cloudinary trong file .env")
    });
  }
});

// 3️⃣ Lấy toàn bộ sản phẩm
app.get("/products", authMiddleware, async (req, res) => {
  try {
    // Đảm bảo MongoDB connection sẵn sàng
    const isConnected = await ensureMongoConnection();
    if (!isConnected) {
      return res.status(503).json({ 
        message: "Không thể kết nối đến database. Vui lòng thử lại sau." 
      });
    }

    // Log thông tin database connection
    console.log("📊 Database info:", {
      dbName: mongoose.connection.db?.databaseName,
      readyState: mongoose.connection.readyState,
      host: mongoose.connection.host,
    });

    // Thử query với nhiều collection names khác nhau
    const db = mongoose.connection.db;
    const collections = await db.listCollections().toArray();
    const collectionNames = collections.map(c => c.name);
    console.log("📋 Available collections:", collectionNames);

    // Tìm collection name phù hợp (products, product, sanpham, etc.)
    let products = [];
    const possibleCollectionNames = ["products", "product", "sanpham", "Product", "Products"];
    let foundCollection = null;
    
    for (const collName of possibleCollectionNames) {
      if (collectionNames.includes(collName)) {
        foundCollection = collName;
        console.log(`✅ Found collection: ${collName}`);
        break;
      }
    }

    if (foundCollection) {
      // Query từ collection đã tìm thấy (raw MongoDB query)
      const rawProducts = await db.collection(foundCollection).find({}).toArray();
      console.log(`📦 Querying from collection: ${foundCollection}, found ${rawProducts.length} documents`);
      
      // Convert MongoDB documents sang format Mongoose (convert ObjectId, etc.)
      products = rawProducts.map(doc => {
        const converted = { ...doc };
        if (doc._id) {
          converted._id = doc._id.toString ? doc._id.toString() : doc._id;
        }
        return converted;
      });
    } else {
      // Thử dùng model Product (mặc định)
      console.log("⚠️ Collection name not found in list, using Product model");
      products = await Product.find().lean();
    }
    
    console.log("📦 Products found:", products.length);
    if (products.length > 0) {
      console.log("📦 Sample product (raw):", JSON.stringify(products[0], null, 2));
      console.log("📦 Product fields:", Object.keys(products[0]));
    }
    
    // Đảm bảo trả về array, ngay cả khi rỗng
    if (!Array.isArray(products)) {
      console.warn("⚠️ Products query không trả về array, trả về array rỗng");
      return res.json([]);
    }
    
    // Map dữ liệu để đảm bảo format đúng (xử lý trường hợp field names khác)
    const mappedProducts = products.map(p => {
      // Helper function để lấy giá trị với fallback
      const getValue = (obj, ...keys) => {
        for (const key of keys) {
          const value = obj[key];
          if (value !== null && value !== undefined && value !== "") {
            return value;
          }
        }
        return null;
      };

      // Lấy các giá trị từ database
      const name = getValue(p, "name", "productName", "product_name", "title");
      const stock = Number(p.stock) || Number(p.quantity) || Number(p.qty) || Number(p.so_luong) || 0;
      const categoryName = getValue(p, "categoryName", "category", "categories", "loai");
      
      // Xử lý color: database mới không có color, dùng categoryName làm màu
      let color = getValue(p, "color", "colors", "mau");
      if (!color && categoryName) {
        color = categoryName; // Dùng categoryName làm màu nếu không có color
      }
      if (!color) {
        color = "Không rõ";
      }

      return {
        _id: p._id,
        // Database mới dùng 'name' thay vì 'productName'
        productName: name || "Không rõ tên",
        price: Number(p.price) || Number(p.gia) || Number(p.gia_ban) || 0,
        // Database mới không có 'color', dùng categoryName làm màu
        color: color,
        description: getValue(p, "description", "desc", "mo_ta") || "",
        // Database mới dùng 'stock' thay vì 'quantity'
        quantity: stock,
        // Database mới dùng 'categoryName' thay vì 'category'
        category: categoryName || "",
        imageUrl: getValue(p, "imageUrl", "image_url", "image") || "",
        createdAt: p.createdAt || p.created_at || p.created || new Date(),
        updatedAt: p.updatedAt || p.updated_at || p.updated || new Date(),
        // Giữ lại các fields mới từ database
        status: p.status,
        inStock: p.inStock,
        rating: p.rating,
        ratingCount: p.ratingCount,
      };
    });
    
    console.log("📦 Mapped products sample:", JSON.stringify(mappedProducts[0] || {}, null, 2));
    
    res.json(mappedProducts);
  } catch (err) {
    console.error("❌ Lỗi khi lấy danh sách sản phẩm:", err);
    console.error("❌ Error stack:", err.stack);
    res.status(500).json({ 
      message: "Lỗi server khi tải danh sách sản phẩm.",
      error: process.env.NODE_ENV === "development" ? err.message : undefined
    });
  }
});

// 4️⃣ Cập nhật sản phẩm theo ID
app.put("/update/:id", authMiddleware, managerMiddleware, async (req, res) => {
  try {
    const { id } = req.params;
    const { productName, price, color, description, quantity } = req.body;

    // Validation: Tên sản phẩm không để trống
    if (!productName || typeof productName !== "string" || productName.trim().length === 0) {
      return res
        .status(400)
        .json({ message: "Tên sản phẩm không được để trống." });
    }

    // Validation: Giá phải là số và lớn hơn 0
    if (price === undefined || price === null || isNaN(Number(price)) || Number(price) <= 0) {
      return res
        .status(400)
        .json({ message: "Giá sản phẩm phải là số và lớn hơn 0." });
    }

    // Validation: Màu sắc không để trống
    if (!color || typeof color !== "string" || color.trim().length === 0) {
      return res
        .status(400)
        .json({ message: "Màu sắc không được để trống." });
    }

    // Kiểm tra sản phẩm tồn tại
    const product = await Product.findById(id);
    if (!product) {
      return res
        .status(404)
        .json({ message: "❌ Không tìm thấy sản phẩm cần cập nhật." });
    }

    // Validation: Kiểm tra trùng tên sản phẩm (trừ sản phẩm hiện tại)
    const trimmedProductName = productName.trim();
    const existingProduct = await Product.findOne({
      productName: { $regex: new RegExp(`^${trimmedProductName}$`, "i") },
      _id: { $ne: id }, // Loại trừ sản phẩm hiện tại
    });

    if (existingProduct) {
      return res
        .status(400)
        .json({ message: "Tên sản phẩm đã tồn tại. Vui lòng chọn tên khác." });
    }

    // Cập nhật sản phẩm
    product.productName = trimmedProductName;
    product.price = Number(price);
    product.color = color.trim();
    product.description = description || "";
    product.quantity = quantity !== undefined ? quantity : product.quantity;
    product.category = req.body.category !== undefined ? req.body.category.trim() : product.category;
    product.imageUrl = req.body.imageUrl !== undefined ? req.body.imageUrl : product.imageUrl;
    const updatedProduct = await product.save();

    console.log("✏️ Đã cập nhật sản phẩm:", id);

    // Trả về danh sách mới sau khi cập nhật
    const updatedProducts = await Product.find();
    res.json({
      message: "✏️ Cập nhật sản phẩm thành công!",
      product: updatedProduct,
      updatedList: updatedProducts,
    });
  } catch (err) {
    console.error("❌ Lỗi khi cập nhật sản phẩm:", err);
    res.status(500).json({ message: "Lỗi server khi cập nhật sản phẩm." });
  }
});

// 5️⃣ Xoá sản phẩm theo ID
app.delete("/delete/:id", authMiddleware, managerMiddleware, async (req, res) => {
  try {
    const { id } = req.params;

    // Kiểm tra sản phẩm tồn tại
    const product = await Product.findById(id);
    if (!product) {
      return res
        .status(404)
        .json({ message: "❌ Không tìm thấy sản phẩm cần xoá." });
    }

    // Xoá sản phẩm trong MongoDB
    await Product.findByIdAndDelete(id);

    console.log("🗑️ Đã xoá sản phẩm:", id);

    // Trả về danh sách mới sau khi xoá
    const updatedProducts = await Product.find();
    res.json({
      message: "🗑️ Xoá sản phẩm thành công!",
      updatedList: updatedProducts,
    });
  } catch (err) {
    console.error("❌ Lỗi khi xoá sản phẩm:", err);
    res.status(500).json({ message: "Lỗi server khi xoá sản phẩm." });
  }
});

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Trang mặc định: đăng nhập
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "auth.html"));
});

// Trang tổng quan
app.get("/dashboard", (req, res) => {
  res.sendFile(path.join(__dirname, "dashboard.html"));
});

// Trang quản lý sản phẩm
app.get("/manage-products", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

// Trang cài đặt QR Code
app.get("/qr-settings", (req, res) => {
  res.sendFile(path.join(__dirname, "qr-settings.html"));
});

// Trang tổng quan nhân viên
app.get("/employee-dashboard", (req, res) => {
  res.sendFile(path.join(__dirname, "employee-dashboard.html"));
});

// Trang xuất hàng nhân viên
app.get("/employee-export", (req, res) => {
  res.sendFile(path.join(__dirname, "employee-export.html"));
});

// Upload QR Code lên Cloudinary (Cho Employee)
app.post("/upload-qr", authMiddleware, employeeMiddleware, uploadQR.single("qrImage"), async (req, res) => {
  try {
    // Kiểm tra cấu hình Cloudinary
    if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
      console.error("❌ Thiếu cấu hình Cloudinary trong file .env");
      return res.status(500).json({ 
        message: "Chưa cấu hình Cloudinary. Vui lòng thêm CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, và CLOUDINARY_API_SECRET vào file .env" 
      });
    }

    if (!req.file) {
      return res.status(400).json({ message: "Không có file ảnh được upload." });
    }

    if (!req.file.path) {
      return res.status(500).json({ message: "Upload ảnh thất bại. Không nhận được URL từ Cloudinary." });
    }

    res.json({
      message: "Upload mã QR thành công!",
      imageUrl: req.file.path,
    });
  } catch (err) {
    console.error("❌ Lỗi khi upload mã QR:", err);
    res.status(500).json({ 
      message: "Lỗi server khi upload mã QR: " + (err.message || "Vui lòng kiểm tra cấu hình Cloudinary trong file .env")
    });
  }
});

// 6️⃣ Xuất hàng (Chỉ Employee)
app.post("/export", authMiddleware, employeeMiddleware, async (req, res) => {
  try {
    const { productId, quantity, note } = req.body;

    if (!productId || !quantity || quantity <= 0) {
      return res.status(400).json({ 
        message: "Vui lòng cung cấp productId và số lượng hợp lệ (lớn hơn 0)." 
      });
    }

    const product = await Product.findById(productId);
    if (!product) {
      return res.status(404).json({ message: "Không tìm thấy sản phẩm." });
    }

    const currentQuantity = Number(product.quantity) || 0;
    if (quantity > currentQuantity) {
      return res.status(400).json({ 
        message: `Số lượng xuất (${quantity}) vượt quá số lượng hiện có (${currentQuantity}).` 
      });
    }

    // Cập nhật số lượng
    const newQuantity = currentQuantity - quantity;
    await Product.findByIdAndUpdate(productId, { quantity: newQuantity });

    console.log(`📦 Đã xuất ${quantity} sản phẩm ${product.productName}. Số lượng còn lại: ${newQuantity}`);

    // Trả về sản phẩm đã cập nhật
    const updatedProduct = await Product.findById(productId);
    res.json({
      message: `Đã xuất ${quantity} sản phẩm "${product.productName}" thành công!`,
      product: updatedProduct,
      exportedQuantity: quantity,
      remainingQuantity: newQuantity,
    });
  } catch (err) {
    console.error("❌ Lỗi khi xuất hàng:", err);
    res.status(500).json({ message: "Lỗi server khi xuất hàng." });
  }
});

// 🚀 Khởi động server
const PORT = process.env.PORT || 5000;

// Chỉ chạy server khi không phải trên Vercel (development)
if (process.env.NODE_ENV !== "test" && !process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`🚀 Server đang chạy tại http://localhost:${PORT}`);
  });
}

export default app;
