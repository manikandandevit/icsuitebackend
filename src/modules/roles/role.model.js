import mongoose from "mongoose";

const modulePermissionSchema = new mongoose.Schema(
  {
    view: { type: Boolean, default: false },
    add: { type: Boolean, default: false },
    edit: { type: Boolean, default: false },
    download: { type: Boolean, default: false },
    delete: { type: Boolean, default: false },
    move: { type: Boolean, default: false },
    approve: { type: Boolean, default: false },
    reject: { type: Boolean, default: false },
  },
  { _id: false }
);

const roleSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    description: { type: String, trim: true, default: "" },
    isActive: { type: Boolean, default: true },
    permissions: {
      type: Map,
      of: modulePermissionSchema,
      default: () => ({}),
    },
  },
  { timestamps: true, collection: "Role" }
);

export const Role = mongoose.model("Role", roleSchema);
