import express from "express";
import UserController from "@controllers/userController";
import { verifyProfileImage } from "@controllers/verificationController";
import { authorize } from "@middlewares/authorization";
import { asyncHandler } from "@shared/asyncHandler";
import { upload } from "@utils/multerConfig";
import { Request, Response, NextFunction } from "express";
import User from "@models/userModel";
import Friend from "@models/friendModel";
import { any } from "@tensorflow/tfjs-node";
import { City } from '../models/city';

const router = express.Router();

router.get("/find-friends", authorize, asyncHandler(UserController.findFriends));
router.get("/", authorize, asyncHandler(UserController.get));
router.patch("/update", authorize, upload.array("photo", 10), asyncHandler(UserController.update));
router.post("/verify-image", authorize, (req: Request, res: Response, next: NextFunction) => {
  upload.single("selfie" )(req, res, (error: any) => {
    if (error) {
      return res.status(400).json({
        success: false,
        message: "File upload error: " + error.message
      });
    }
    verifyProfileImage(req, res, next);
  });
});
router.get("/check-username", async (req, res) => {
  const { username } = req.query;
  const isTaken = await User.exists({ userName: username });
  res.json({ available: !isTaken });
});
router.get('/cities/:stateName', async (req, res) => {
  const { stateName } = req.params;
  
  try {
    const cities = await City.find({ state_name: new RegExp(`^${stateName}$`, 'i') }).sort({ city: 1 });    
    
    // Transform data to match frontend expectations
    const transformed = cities.map((city: any) => ({
      id: city._id.toString(),
      name: city.city,
      state_name: city.state_name,
      lat: city.lat,
      lng: city.lng
    }));

    res.json(transformed);
  } catch (error) {
    console.error('Error fetching cities:', error);
    res.status(500).json({ error: 'Failed to fetch cities' });
  }
});
// router.get("/search", async (req, res) => {
//   try {
//     const { query, limit = 10 } = req.query;
//     const userId = req.user?.userId;

//     if (!query || typeof query !== "string") {
//       return res.status(400).json({
//         success: false,
//         message: "Search query is required",
//       });
//     }

//     // Search users by name or username
//     const users = await User.find({
//       $and: [
//         { _id: { $ne: userId } }, // Exclude current user
//         {
//           $or: [
//             { name: { $regex: query, $options: "i" } },
//             { userName: { $regex: query, $options: "i" } },
//           ],
//         },
//       ],
//     })
//       .select("name userName photo bio isVerified")
//       .limit(Number(limit));

//     res.status(200).json({
//       success: true,
//       data: users,
//     });
//   } catch (error: any) {
//     res.status(500).json({
//       success: false,
//       message: "Error searching users",
//       error: error.message,
//     });
//   }
// });

// Get user's friends for creating groups
router.get("/friends", async (req, res) => {
  try {
    const userId = req.user?.userId;

    const friendships = await Friend.find({
      $or: [{ user1: userId }, { user2: userId }],
    })
      .populate("user1", "name userName photo isVerified")
      .populate("user2", "name userName photo isVerified");

    // Extract friend data
    const friends = friendships.map(friendship => {
      const friend = friendship.user1._id.toString() === userId 
        ? friendship.user2 
        : friendship.user1;
      return friend;
    });

    res.status(200).json({
      success: true,
      data: friends,
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: "Error fetching friends",
      error: error.message,
    });
  }
});
export default router;
