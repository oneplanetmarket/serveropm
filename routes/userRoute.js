import express from 'express';
import { isAuth, login, logout, register, googleAuthDirect, googleAuthRedirect, googleCallback, forgotPassword, resetPassword } from '../controllers/userController.js';
import authUser from '../middlewares/authUser.js';

const userRouter = express.Router();

userRouter.post('/register', register)
userRouter.post('/login', login)
userRouter.post('/google-auth', googleAuthDirect)
userRouter.get('/google-auth-redirect', googleAuthRedirect)
userRouter.get('/google-callback', googleCallback)
userRouter.post('/forgot-password', forgotPassword)
userRouter.post('/reset-password', resetPassword)
userRouter.get('/is-auth', authUser, isAuth)
userRouter.get('/logout', authUser, logout)

export default userRouter