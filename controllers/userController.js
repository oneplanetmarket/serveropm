import User from '../models/User.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import googleAuth from '../configs/googleAuth.js';
import { google } from 'googleapis';
import { transporter } from '../configs/mailer.js';
import { sendWelcomeEmail, sendPasswordResetEmail } from '../services/emailService.js';

// Register User : /api/user/register
export const register = async (req, res)=>{
    try {
        const { name, email, password } = req.body;

        if(!name || !email || (!password && !req.body.googleId)){
            return res.json({success: false, message: 'Missing Details'})
        }

        const existingUser = await User.findOne({email});

        if(existingUser)
            return res.json({success: false, message: 'User already exists'})

        let userData = {name, email};
        
        if(password) {
            const hashedPassword = await bcrypt.hash(password, 10);
            userData.password = hashedPassword;
            userData.authProvider = 'local';
        } else if(req.body.googleId) {
            userData.googleId = req.body.googleId;
            userData.authProvider = 'google';
            userData.profilePicture = req.body.profilePicture;
        }

        const user = await User.create(userData);

        const token = jwt.sign({id: user._id}, process.env.JWT_SECRET, {expiresIn: '7d'});

        res.cookie('token', token, {
            httpOnly: true, // Prevent JavaScript to access cookie
            secure: process.env.NODE_ENV === 'production', // Use secure cookies in production
            sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'strict', // CSRF protection
            maxAge: 7 * 24 * 60 * 60 * 1000, // Cookie expiration time
        })

        // Send welcome email (non-blocking)
        try {
            await sendWelcomeEmail(user.email, user.name);
        } catch (emailError) {
            console.error('Failed to send welcome email:', emailError);
            // Don't fail registration if email fails
        }

        return res.json({success: true, user: {email: user.email, name: user.name}})
    } catch (error) {
        console.log(error.message);
        res.json({ success: false, message: error.message });
    }
}

// Login User : /api/user/login
export const login = async (req, res)=>{
    try {
        const { email, password } = req.body;

        if(!email || !password)
            return res.json({success: false, message: 'Email and password are required'});
        
        const user = await User.findOne({email});

        if(!user){
            return res.json({success: false, message: 'Invalid email or password'});
        }

        // Handle Google login
        if(user.authProvider === 'google' && req.body.googleToken) {
            // Verify Google token here if needed
            // For now, we'll trust the frontend verification
        } else if(user.authProvider === 'local' || !user.authProvider) {
            if(!user.password) {
                return res.json({success: false, message: 'Please sign in with Google'});
            }
            const isMatch = await bcrypt.compare(password, user.password)
            if(!isMatch)
                return res.json({success: false, message: 'Invalid email or password'});
        }

        const token = jwt.sign({id: user._id}, process.env.JWT_SECRET, {expiresIn: '7d'});

        res.cookie('token', token, {
            httpOnly: true, 
            secure: process.env.NODE_ENV === 'production',
            sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'strict',
            maxAge: 7 * 24 * 60 * 60 * 1000,
        })

        return res.json({success: true, user: {email: user.email, name: user.name}})
    } catch (error) {
        console.log(error.message);
        res.json({ success: false, message: error.message });
    }
}

// Google OAuth Redirect : /api/user/google-auth-redirect
export const googleAuthRedirect = async (req, res) => {
    try {
        const redirectUrl = `https://accounts.google.com/oauth/authorize?client_id=${process.env.GOOGLE_CLIENT_ID}&redirect_uri=${req.protocol}://${req.get('host')}/api/user/google-callback&response_type=code&scope=profile email`;
        res.redirect(redirectUrl);
    } catch (error) {
        console.log(error.message);
        res.status(500).send('Authentication error');
    }
};

// Google OAuth Callback : /api/user/google-callback
export const googleCallback = async (req, res) => {
    try {
        const { code } = req.query;

        if (!code) {
            return res.status(400).send('Authorization code not provided');
        }

        // Exchange code for tokens
        const { tokens } = await googleAuth.getToken(code);
        googleAuth.setCredentials(tokens);

        // Get user info from Google
        const oauth2 = google.oauth2({ version: 'v2', auth: googleAuth });
        const { data: profile } = await oauth2.userinfo.get();

        // Check if user exists
        let user = await User.findOne({ email: profile.email });

        if (user) {
            // User exists, update Google info if needed
            if (user.authProvider === 'local' && !user.googleId) {
                user.googleId = profile.id;
                user.profilePicture = profile.picture;
                user.authProvider = 'google';
                await user.save();
            }
        } else {
            // Create new user
            user = await User.create({
                name: profile.name,
                email: profile.email,
                googleId: profile.id,
                profilePicture: profile.picture,
                authProvider: 'google'
            });
        }

        // Create JWT token
        const jwtToken = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '7d' });

        res.cookie('token', jwtToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'strict',
            maxAge: 7 * 24 * 60 * 60 * 1000,
        });

        // Close popup and redirect parent
        res.send(`
            <script>
                window.opener.postMessage({success: true, user: {email: '${user.email}', name: '${user.name}'}}, '*');
                window.close();
            </script>
        `);

    } catch (error) {
        console.log('Google callback error:', error.message);
        res.send(`
            <script>
                window.opener.postMessage({success: false, error: 'Authentication failed'}, '*');
                window.close();
            </script>
        `);
    }
};

// Direct Google Sign-In/Sign-Up : /api/user/google-auth  
export const googleAuthDirect = async (req, res) => {
    try {
        const { token, name, email, googleId, profilePicture } = req.body;

        if (!token || !email) {
            return res.json({ success: false, message: 'Missing Google authentication data' });
        }

        // Check if user exists
        let user = await User.findOne({ email });

        if (user) {
            // User exists, log them in
            if (user.authProvider === 'local' && !user.googleId) {
                // Link Google account to existing local account
                user.googleId = googleId;
                user.profilePicture = profilePicture;
                user.authProvider = 'google';
                await user.save();
            }
        } else {
            // Create new user
            user = await User.create({
                name,
                email,
                googleId,
                profilePicture,
                authProvider: 'google'
            });

            // Send welcome email for new Google users (non-blocking)
            try {
                await sendWelcomeEmail(user.email, user.name);
            } catch (emailError) {
                console.error('Failed to send welcome email:', emailError);
                // Don't fail registration if email fails
            }
        }

        const jwtToken = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '7d' });

        res.cookie('token', jwtToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'strict',
            maxAge: 7 * 24 * 60 * 60 * 1000,
        });

        return res.json({ 
            success: true, 
            user: { 
                email: user.email, 
                name: user.name,
                profilePicture: user.profilePicture 
            } 
        });

    } catch (error) {
        console.log(error.message);
        res.json({ success: false, message: error.message });
    }
};

// Request Password Reset : /api/user/forgot-password
export const forgotPassword = async (req, res) => {
    try {
        const { email } = req.body;

        if (!email) {
            return res.json({ success: false, message: 'Email is required' });
        }

        const user = await User.findOne({ email });

        if (!user) {
            return res.json({ success: false, message: 'User not found' });
        }

        if (user.authProvider === 'google') {
            return res.json({ success: false, message: 'Please sign in with Google' });
        }

        // Generate reset token
        const resetToken = crypto.randomBytes(32).toString('hex');
        const resetPasswordToken = crypto.createHash('sha256').update(resetToken).digest('hex');

        user.resetPasswordToken = resetPasswordToken;
        user.resetPasswordExpires = Date.now() + 10 * 60 * 1000; // 10 minutes
        await user.save();

        // Create reset URL
        const resetUrl = `${req.protocol}://${req.get('host')}/reset-password/${resetToken}`;

        try {
            await sendPasswordResetEmail(user.email, user.name, resetUrl);
            res.json({ success: true, message: 'Password reset email sent' });
        } catch (emailError) {
            user.resetPasswordToken = undefined;
            user.resetPasswordExpires = undefined;
            await user.save();

            console.log('Email error:', emailError);
            res.json({ success: false, message: 'Email could not be sent' });
        }

    } catch (error) {
        console.log(error.message);
        res.json({ success: false, message: error.message });
    }
};

// Reset Password : /api/user/reset-password
export const resetPassword = async (req, res) => {
    try {
        const { token, password } = req.body;

        if (!token || !password) {
            return res.json({ success: false, message: 'Token and password are required' });
        }

        // Hash token to compare with stored token
        const resetPasswordToken = crypto.createHash('sha256').update(token).digest('hex');

        const user = await User.findOne({
            resetPasswordToken,
            resetPasswordExpires: { $gt: Date.now() }
        });

        if (!user) {
            return res.json({ success: false, message: 'Token is invalid or has expired' });
        }

        // Set new password
        const hashedPassword = await bcrypt.hash(password, 10);
        user.password = hashedPassword;
        user.resetPasswordToken = undefined;
        user.resetPasswordExpires = undefined;
        await user.save();

        res.json({ success: true, message: 'Password has been reset successfully' });

    } catch (error) {
        console.log(error.message);
        res.json({ success: false, message: error.message });
    }
};

// Check Auth : /api/user/is-auth
export const isAuth = async (req, res)=>{
    try {
        const { userId } = req.body;
        const user = await User.findById(userId).select("-password");
        
        if(!user) {
            return res.json({success: false, message: 'User not found'});
        }
        
        return res.json({success: true, user})

    } catch (error) {
        console.log(error.message);
        res.json({ success: false, message: error.message });
    }
}

// Logout User : /api/user/logout
export const logout = async (req, res)=>{
    try {
        res.clearCookie('token', {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'strict',
        });
        return res.json({ success: true, message: "Logged Out" })
    } catch (error) {
        console.log(error.message);
        res.json({ success: false, message: error.message });
    }
}