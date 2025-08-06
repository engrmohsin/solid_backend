import { Document, model, Schema, Types } from "mongoose";

export type GroupSchema = Document & {
  name: string;
  description?: string;
  avatar?: string;
  admin: Types.ObjectId;
  members: Types.ObjectId[];
  lastMessage?: Types.ObjectId;
  lastActivity: Date;
  isActive: boolean;
};

const groupSchema = new Schema<GroupSchema>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    description: {
      type: String,
      default: "",
    },
    avatar: {
      type: String,
      default: "",
    },
    admin: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    members: [{
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    }],
    lastMessage: {
      type: Schema.Types.ObjectId,
      ref: "Message",
    },
    lastActivity: {
      type: Date,
      default: Date.now,
    },
    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

const Group = model<GroupSchema>("Group", groupSchema);
export default Group;