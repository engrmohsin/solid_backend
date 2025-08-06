import { Document, model, Schema, Types } from "mongoose";

export type MessageSchema = Document & {
  sender: Types.ObjectId;
  chatId?: Types.ObjectId;
  groupId?: Types.ObjectId;
  content: string;
  messageType: "text" | "image" | "audio" | "video" | "file";
  mediaUrl?: string;
  fileName?: string;
  fileSize?: number;
  replyTo?: Types.ObjectId;
  readBy: {
    user: Types.ObjectId;
    readAt: Date;
  }[];
  isDeleted: boolean;
  deletedAt?: Date;
};

const messageSchema = new Schema<MessageSchema>(
  {
    sender: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    chatId: {
      type: Schema.Types.ObjectId,
      ref: "Chat",
    },
    groupId: {
      type: Schema.Types.ObjectId,
      ref: "Group",
    },
    content: {
      type: String,
      required: true,
    },
    messageType: {
      type: String,
      enum: ["text", "image", "audio", "video", "file"],
      default: "text",
    },
    mediaUrl: {
      type: String,
      default: "",
    },
    fileName: {
      type: String,
      default: "",
    },
    fileSize: {
      type: Number,
      default: 0,
    },
    replyTo: {
      type: Schema.Types.ObjectId,
      ref: "Message",
    },
    readBy: [{
      user: {
        type: Schema.Types.ObjectId,
        ref: "User",
      },
      readAt: {
        type: Date,
        default: Date.now,
      },
    }],
    isDeleted: {
      type: Boolean,
      default: false,
    },
    deletedAt: {
      type: Date,
    },
  },
  { timestamps: true }
);

// Index for efficient querying
messageSchema.index({ chatId: 1, createdAt: -1 });
messageSchema.index({ groupId: 1, createdAt: -1 });

const Message = model<MessageSchema>("Message", messageSchema);
export default Message;