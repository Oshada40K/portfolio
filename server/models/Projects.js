// server/models/Project.js
import mongoose from "mongoose";

const projectSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    desc: { type: String, default: "" },
    link: { type: String, default: "" },
    tags: { type: [String], default: [] }, // optional
  },
  { timestamps: true }
);

const Project = mongoose.model("Project", projectSchema);
export default Project;
