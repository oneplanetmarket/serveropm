import mongoose from "mongoose";

const userSchema = new mongoose.Schema({
    name: {type: String, required: true },
    email: {type: String, required: true, unique: true},
    password: {type: String },
    googleId: {type: String},
    profilePicture: {type: String},
    authProvider: {type: String, default: 'local'}, // 'local' or 'google'
    resetPasswordToken: {type: String},
    resetPasswordExpires: {type: Date},
    cartItems: {type: Object, default: {} },
}, {minimize: false})

const User = mongoose.models.user || mongoose.model('user', userSchema)

export default User