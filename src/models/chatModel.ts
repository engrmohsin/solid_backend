import { Document, model, Schema, Types } from "mongoose";

export type ChatSchema = Document & {
  participants: Types.ObjectId[];
  chatType: "direct" | "group";
  lastMessage?: Types.ObjectId;
  lastActivity: Date;
  isActive: boolean;
};

const chatSchema = new Schema<ChatSchema>(
  {
    participants: [{
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    }],
    chatType: {
      type: String,
      enum: ["direct", "group"],
      default: "direct",
    },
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

// Ensure unique direct chats between two users
chatSchema.index({ participants: 1, chatType: 1 });

const Chat = model<ChatSchema>("Chat", chatSchema);
export default Chat;