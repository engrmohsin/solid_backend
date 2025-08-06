import { Request, Response, NextFunction } from "express";
import { StatusCodes } from "http-status-codes";
import { asyncHandler } from "@shared/asyncHandler";
import User from "../models/userModel";
import Auth from "../models/authModel";
import * as faceapi from "face-api.js";
import * as canvas from "canvas";
import * as fs from "fs";
import * as path from "path";

// Patch face-api.js to work with canvas
const { Canvas, Image, ImageData } = canvas;
faceapi.env.monkeyPatch({ 
  Canvas: Canvas as any, 
  Image: Image as any, 
  ImageData: ImageData as any 
});

// Load face-api models (do this once when server starts)
const loadModels = async (): Promise<void> => {
  const MODEL_PATH = path.join(__dirname, "../models/face-api-models"); // Make sure this path exists
  
  try {
    console.log("Loading face-API models from:", MODEL_PATH);
    
    // Check if model directory exists
    if (!fs.existsSync(MODEL_PATH)) {
      throw new Error(`Model directory not found: ${MODEL_PATH}`);
    }

    await Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromDisk(MODEL_PATH),
      faceapi.nets.faceLandmark68Net.loadFromDisk(MODEL_PATH),
      faceapi.nets.faceRecognitionNet.loadFromDisk(MODEL_PATH),
    ]);
    
    console.log("Face-API models loaded successfully");
  } catch (error) {
    console.error("Error loading face-API models:", error);
    throw error;
  }
};

interface VerifyProfileRequest extends Request {
  file?: Express.Multer.File;
  body: {
    userId: string;
  };
}

interface VerificationResponse {
  success: boolean;
  verified?: boolean;
  message: string;
  similarity?: string;
  data?: {
    isVerified: boolean;
    verificationDate: Date;
  };
}

const verifyProfileImage = asyncHandler(
  async (req: VerifyProfileRequest, res: Response<VerificationResponse>, next: NextFunction): Promise<void> => {
    try {
      const { userId } = req.body;
      
      // Validate required data
      if (!req.file) {
        res.status(StatusCodes.BAD_REQUEST).json({
          success: false,
          message: "Selfie image is required"
        });
        return;
      }

      if (!userId) {
        res.status(StatusCodes.BAD_REQUEST).json({
          success: false,
          message: "User ID is required"
        });
        return;
      }

      // Get user data
      const user = await User.findById(userId);
      if (!user) {
        res.status(StatusCodes.NOT_FOUND).json({
          success: false,
          message: "User not found"
        });
        return;
      }

      // Check if user has profile photos
      if (user && (!user.photo || user.photo.length === 0)) {
        res.status(StatusCodes.BAD_REQUEST).json({
          success: false,
          message: "No profile picture found. Please upload a profile picture first."
        });
        return;
      }

      // Get the profile picture URL and selfie path
      const profilePictureUrl = user.photo[0];
      const selfiePath = req.file.path;

      // Convert WebP URL to a supported format (JPEG)
      const convertedProfileUrl = profilePictureUrl.includes('.webp') 
        ? profilePictureUrl.replace('.webp', '.jpg').replace('/upload/', '/upload/f_jpg,q_auto/')
        : profilePictureUrl;

      console.log("Original profile URL:", profilePictureUrl);
      console.log("Converted profile URL:", convertedProfileUrl);

      // Verify profile picture URL exists
      const profilePictureExists = await checkUrlExists(convertedProfileUrl);
      if (!profilePictureExists) {
        res.status(StatusCodes.BAD_REQUEST).json({
          success: false,
          message: "Profile picture not accessible"
        });
        return;
      }

      // Verify selfie file exists locally
      if (!fs.existsSync(selfiePath)) {
        res.status(StatusCodes.BAD_REQUEST).json({
          success: false,
          message: "Selfie file not found"
        });
        return;
      }

      console.log("Starting face verification...");
      console.log("Profile picture URL:", convertedProfileUrl);
      console.log("Selfie path:", selfiePath);

      // Load and process images with error handling
      let profileImage, selfieImage;
      
      try {
        console.log("Loading profile image from URL...");
        profileImage = await canvas.loadImage(convertedProfileUrl);
        console.log("Profile image loaded successfully");
      } catch (error) {
        console.error("Error loading profile image:", error);
        res.status(StatusCodes.BAD_REQUEST).json({
          success: false,
          message: "Failed to load profile picture. Please check if the image is accessible."
        });
        return;
      }

      try {
        console.log("Loading selfie image from local file...");
        selfieImage = await canvas.loadImage(selfiePath);
        console.log("Selfie image loaded successfully");
      } catch (error) {
        console.error("Error loading selfie image:", error);
        res.status(StatusCodes.BAD_REQUEST).json({
          success: false,
          message: "Failed to load selfie image. Please try uploading again."
        });
        return;
      }

      // Create canvases with proper typing and error handling
      let profileCanvas, selfieCanvas, profileCtx, selfieCtx;
      
      try {
        profileCanvas = canvas.createCanvas(profileImage.width, profileImage.height);
        profileCtx = profileCanvas.getContext('2d');
        profileCtx.drawImage(profileImage, 0, 0);
        console.log("Profile canvas created successfully");

        selfieCanvas = canvas.createCanvas(selfieImage.width, selfieImage.height);
        selfieCtx = selfieCanvas.getContext('2d');
        selfieCtx.drawImage(selfieImage, 0, 0);
        console.log("Selfie canvas created successfully");
      } catch (error) {
        console.error("Error creating canvases:", error);
        res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({
          success: false,
          message: "Failed to process images. Please try again."
        });
        return;
      }

      // Detect faces and get descriptors
      let profileDetection, selfieDetection;
      
      try {
        console.log("Detecting faces in profile picture...");
        profileDetection = await faceapi
          .detectSingleFace(profileCanvas as any)
          .withFaceLandmarks()
          .withFaceDescriptor();
        console.log("Profile face detection completed");

        console.log("Detecting faces in selfie...");
        selfieDetection = await faceapi
          .detectSingleFace(selfieCanvas as any)
          .withFaceLandmarks()
          .withFaceDescriptor();
        console.log("Selfie face detection completed");
      } catch (error) {
        console.error("Error during face detection:", error);
        
        // Clean up selfie file
        try {
          fs.unlinkSync(selfiePath);
        } catch (cleanupError) {
          console.warn("Failed to cleanup selfie file:", cleanupError);
        }
        
        res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({
          success: false,
          message: "Failed to detect faces. Please ensure the images are clear and try again."
        });
        return;
      }

      // Clean up selfie file immediately (don't store it)
      try {
        fs.unlinkSync(selfiePath);
        console.log("Selfie file cleaned up");
      } catch (cleanupError) {
        console.warn("Failed to cleanup selfie file:", cleanupError);
      }

      // Check if faces were detected
      if (!profileDetection) {
        res.status(StatusCodes.BAD_REQUEST).json({
          success: false,
          verified: false,
          message: "No face detected in profile picture. Please upload a clear profile picture with a visible face."
        });
        return;
      }

      if (!selfieDetection) {
        res.status(StatusCodes.BAD_REQUEST).json({
          success: false,
          verified: false,
          message: "No face detected in selfie. Please ensure your face is clearly visible and try again."
        });
        return;
      }

      console.log("Faces detected, comparing...");

      // Calculate distance between face descriptors
      const distance = faceapi.euclideanDistance(
        profileDetection.descriptor,
        selfieDetection.descriptor
      );

      console.log("Face comparison distance:", distance);

      // Threshold for face matching (lower = more similar)
      // Typical threshold is around 0.4-0.6
      const SIMILARITY_THRESHOLD = 0.5;
      const isMatch = distance < SIMILARITY_THRESHOLD;

      console.log(`Faces ${isMatch ? 'match' : 'do not match'} (distance: ${distance})`);

      // Update verification attempts
      await User.findByIdAndUpdate(
        userId,
        { 
          $inc: { verificationAttempts: 1 },
          $set: { lastVerificationAttempt: new Date() }
        }
      );

      if (isMatch) {
        // Update user verification status
        const verificationDate = new Date();
        const updatedUser = await User.findByIdAndUpdate(
          userId,
          { 
            $set: { 
              isVerified: true,
              verificationDate: verificationDate
            }
          },
          { new: true }
        );

        // Also update in Auth model if needed
        if (user.auth) {
          await Auth.findByIdAndUpdate(
            user.auth,
            { $set: { isVerified: true } },
            { new: true }
          );
        }

        res.status(StatusCodes.OK).json({
          success: true,
          verified: true,
          message: "Profile verification successful! Your profile has been verified.",
          similarity: ((1 - distance) * 100).toFixed(1) + "%", // Convert to percentage
          data: {
            isVerified: true,
            verificationDate: verificationDate
          }
        });
        return;
      } else {
        res.status(StatusCodes.BAD_REQUEST).json({
          success: false,
          verified: false,
          message: "Face verification failed. The selfie doesn't match your profile picture. Please ensure you're taking a clear selfie and try again.",
          similarity: ((1 - distance) * 100).toFixed(1) + "%"
        });
        return;
      }

    } catch (error: any) {
      console.error("Face verification error:", error);

      // Clean up selfie file in case of error
      if (req.file && req.file.path) {
        try {
          fs.unlinkSync(req.file.path);
        } catch (cleanupError) {
          console.warn("Failed to cleanup selfie file after error:", cleanupError);
        }
      }

      // Handle specific errors
      if (error.message && error.message.includes('models')) {
        res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({
          success: false,
          message: "Face recognition models not loaded. Please try again later."
        });
        return;
      }

      res.status(StatusCodes.INTERNAL_SERVER_ERROR).json({
        success: false,
        message: "An error occurred during verification. Please try again."
      });
    }
  }
);

// Helper function to check if URL exists
async function checkUrlExists(url: string): Promise<boolean> {
  try {
    // Add timeout to prevent hanging requests
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000); // 10 second timeout
    
    const response = await fetch(url, { 
      method: 'HEAD',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Node.js)'
      }
    });
    
    clearTimeout(timeoutId);
    return response.ok;
  } catch (error) {
    console.error("Error checking URL existence:", error);
    return false;
  }
}

export {
  verifyProfileImage,
  loadModels
};