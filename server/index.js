// server/index.js
import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import nodemailer from "nodemailer";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import multer from "multer";
import path from "path";
import fs from "fs";
import { GoogleGenerativeAI } from "@google/generative-ai";

// --- 1. Load env vars (.env) ---
dotenv.config();

// --- 2. Gemini client (no model yet) ---
let genAI = null;

if (!process.env.GEMINI_API_KEY) {
  console.warn("⚠️ GEMINI_API_KEY is not set. /api/chatbot will not work.");
} else {
  try {
    genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    console.log("✅ Gemini client initialized");
  } catch (err) {
    console.error("❌ Failed to initialize Gemini client:", err);
  }
}

// --- 3. MongoDB connect ---
mongoose
  .connect(process.env.MONGO_URI)
  .then(() => console.log("✅ MongoDB connected"))
  .catch((err) => console.error("❌ MongoDB error:", err));

// --- 4. Project model ---
const projectSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    desc: { type: String, default: "" },
    link: { type: String, default: "" },
    // multiple image paths, e.g. "/project-images/1234.png"
    images: { type: [String], default: [] },
    tags: { type: [String], default: [] },
  },
  { timestamps: true }
);

const Project = mongoose.model("Project", projectSchema);

// --- 5. Express app ---
const app = express();

app.use(express.json());
app.use(
  cors({
    origin: process.env.CLIENT_URL || "http://localhost:3000",
    methods: ["GET", "POST", "PUT", "DELETE"],
  })
);

// --- 6. Static folders ---
const cvDir = path.resolve("uploads");
const projectImageDir = path.resolve("project_uploads");

// ensure both folders exist
for (const dir of [cvDir, projectImageDir]) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

// serve files
app.use("/cv", express.static(cvDir));
app.use("/project-images", express.static(projectImageDir));

// --- 7. JWT secret ---
const JWT_SECRET = process.env.ADMIN_JWT_SECRET || "dev_secret_key";

// --- 8. Admin auth middleware ---
function authAdmin(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7)
    : null;

  if (!token) {
    return res.status(401).json({ ok: false, message: "No token provided" });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (decoded.role !== "admin") {
      return res.status(403).json({ ok: false, message: "Not allowed" });
    }
    req.admin = decoded;
    next();
  } catch (err) {
    console.error(err);
    return res
      .status(401)
      .json({ ok: false, message: "Invalid or expired token" });
  }
}

// --- 9. Health route ---
app.get("/api/health", (req, res) => {
  res.json({ ok: true, message: "Server is running" });
});

// --- 10. Contact form route ---
app.post("/api/contact", async (req, res) => {
  try {
    const { name, email, subject, message } = req.body;

    if (!name || !email || !message) {
      return res.status(400).json({ ok: false, message: "Missing fields" });
    }

    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    if (!emailOk) {
      return res.status(400).json({ ok: false, message: "Invalid email" });
    }

    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS,
      },
    });

    await transporter.sendMail({
      from: process.env.EMAIL_USER,
      to: process.env.TO_EMAIL || process.env.EMAIL_USER,
      subject: subject ? `Portfolio: ${subject}` : "Portfolio: New Message",
      text: `Name: ${name}\nEmail: ${email}\n\nMessage:\n${message}`,
      replyTo: email,
    });

    res.json({ ok: true, message: "Message sent successfully!" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, message: "Server error" });
  }
});

// --- 11. Chatbot route (Gemini, free flash model) ---
app.post("/api/chatbot", async (req, res) => {
  try {
    if (!genAI) {
      return res.status(500).json({
        ok: false,
        message: "⚠️ GEMINI_API_KEY not configured on server.",
      });
    }

    const { message } = req.body;
    if (!message || typeof message !== "string") {
      return res.status(400).json({ ok: false, message: "No message" });
    }

    // use a valid, current flash model name
    const model = genAI.getGenerativeModel({
      model: "gemini-flash-latest", // free / flash model
    });

  const prompt = `
You are an AI assistant living inside the portfolio of *Oshada Deneth*.
Your job is to answer visitors' questions about:
- Oshada's bio / who he is
- Oshada's skills & technologies
- His projects
- His experience
- Contact info
- Anything found on his portfolio website

IMPORTANT RULES:
- Always speak as "I" representing Oshada (example: "I am a MERN stack developer...")
- Be friendly, short, clear, and helpful.
- If a question is NOT related to portfolio or tech, answer normally but stay polite.

Here is Oshada’s info:

NAME: Oshada Deneth  
ROLE: MERN Stack Developer  
LOCATION: Sri Lanka  

ABOUT: 
A passionate developer who builds MERN stack projects, portfolio websites, admin dashboards, and web applications.

SKILLS:
Frontend → React.js, HTML, CSS, JavaScript, Tailwind, Bootstrap  
Backend → Node.js, Express.js  
Database → MongoDB  
Tools → GitHub, VS Code, Postman  
Other → JWT Authentication, REST APIs

PROJECTS:
• Portfolio Website – Built using MERN stack  
• Blog Website – Node.js + MongoDB + Admin Panel  
• eCommerce Project – React.js frontend + Express backend  
• Task Manager App – JWT authentication + CRUD  
• Contact form email system with Nodemailer

CONTACT:
Email: oshadadeneth@gmail.com  
Portfolio live: (your URL here)

User question: ${message}
`;

const result = await model.generateContent(prompt);

    const reply = result.response.text();

    return res.json({ ok: true, reply });
  } catch (err) {
    console.error("Gemini Chat Error:", err);
    return res.status(500).json({
      ok: false,
      message: "Server AI error",
      details: err.message,
    });
  }
});

// --- 12. Admin login (returns JWT) ---
app.post("/api/admin/login", (req, res) => {
  const { password } = req.body;

  if (!password || password !== process.env.ADMIN_PASSWORD) {
    return res
      .status(401)
      .json({ ok: false, message: "Invalid admin password" });
  }

  const token = jwt.sign({ role: "admin" }, JWT_SECRET, { expiresIn: "2h" });

  res.json({ ok: true, token });
});

// --- 13. Multer configs ---
// CV upload (PDF only)
const cvStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, cvDir),
  filename: (req, file, cb) => cb(null, "cv.pdf"),
});

const uploadCV = multer({
  storage: cvStorage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype !== "application/pdf") {
      return cb(new Error("Only PDF files are allowed"));
    }
    cb(null, true);
  },
});

// Project images (multiple image/* files)
const projectStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, projectImageDir),
  filename: (req, file, cb) => {
    const unique = Date.now() + "-" + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname) || ".jpg";
    cb(null, unique + ext);
  },
});

const uploadProjectImages = multer({
  storage: projectStorage,
  fileFilter: (req, file, cb) => {
    if (!file.mimetype.startsWith("image/")) {
      return cb(new Error("Only image files are allowed"));
    }
    cb(null, true);
  },
});

// --- 14. CV upload route ---
app.post("/api/admin/cv", authAdmin, uploadCV.single("cv"), (req, res) => {
  try {
    if (!req.file) {
      return res
        .status(400)
        .json({ ok: false, message: "No file uploaded" });
    }

    return res.json({
      ok: true,
      message: "CV uploaded",
      url: "/cv/cv.pdf",
    });
  } catch (err) {
    console.error(err);
    return res
      .status(500)
      .json({ ok: false, message: "Failed to upload CV" });
  }
});

// --- 15. Projects API ---
// GET all (public)
app.get("/api/projects", async (req, res) => {
  try {
    const projects = await Project.find().sort({ createdAt: -1 });
    res.json({ ok: true, projects });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, message: "Failed to load projects" });
  }
});

// GET single project (public)
app.get("/api/projects/:id", async (req, res) => {
  try {
    const p = await Project.findById(req.params.id);
    if (!p) {
      return res
        .status(404)
        .json({ ok: false, message: "Project not found" });
    }
    res.json({ ok: true, project: p });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, message: "Failed to load project" });
  }
});

// ADD project (admin only, with multiple images)
app.post(
  "/api/projects",
  authAdmin,
  uploadProjectImages.array("images", 6),
  async (req, res) => {
    try {
      const { name, desc, link } = req.body;

      if (!name) {
        return res
          .status(400)
          .json({ ok: false, message: "Project name is required" });
      }

      const imagePaths = (req.files || []).map(
        (f) => `/project-images/${f.filename}`
      );

      const project = await Project.create({
        name,
        desc,
        link,
        images: imagePaths,
      });

      res.json({ ok: true, project });
    } catch (err) {
      console.error(err);
      res.status(500).json({ ok: false, message: "Failed to save project" });
    }
  }
);

// UPDATE project (admin only, optional new images)
app.put(
  "/api/projects/:id",
  authAdmin,
  uploadProjectImages.array("images", 6),
  async (req, res) => {
    try {
      const { name, desc, link } = req.body;

      const updateData = {};
      if (typeof name !== "undefined") updateData.name = name;
      if (typeof desc !== "undefined") updateData.desc = desc;
      if (typeof link !== "undefined") updateData.link = link;

      if (req.files && req.files.length > 0) {
        updateData.images = req.files.map(
          (f) => `/project-images/${f.filename}`
        );
      }

      const updated = await Project.findByIdAndUpdate(
        req.params.id,
        updateData,
        { new: true }
      );

      if (!updated) {
        return res
          .status(404)
          .json({ ok: false, message: "Project not found" });
      }

      res.json({ ok: true, project: updated });
    } catch (err) {
      console.error(err);
      res
        .status(500)
        .json({ ok: false, message: "Failed to update project" });
    }
  }
);

// DELETE project
app.delete("/api/projects/:id", authAdmin, async (req, res) => {
  try {
    await Project.findByIdAndDelete(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, message: "Failed to delete project" });
  }
});

// --- 16. Start server ---
const port = process.env.PORT || 5000;
app.listen(port, () => console.log(`🚀 Server running on port ${port}`));
