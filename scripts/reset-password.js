// Emergency password reset for the server admin (e.g. the vault owner forgot their password
// and email isn't set up). Uses MONGODB_URI from backend/.env.
//   npm run reset-password -- someone@example.com "new password"
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { User } from '../src/models/User.js';

const [email, newPassword] = process.argv.slice(2);
if (!email || !newPassword || newPassword.length < 8) {
  console.error('Usage: npm run reset-password -- <email> "<new password, 8+ chars>"');
  process.exit(1);
}
if (!env.mongoUri) {
  console.error('Set MONGODB_URI in backend/.env first.');
  process.exit(1);
}
await mongoose.connect(env.mongoUri, { serverSelectionTimeoutMS: 30000 });
const user = await User.findOne({ email: email.trim().toLowerCase() });
if (!user) {
  console.error(`No account with email ${email}`);
} else {
  user.passwordHash = await bcrypt.hash(newPassword, 12);
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();
  console.log(`✅ Password reset for ${user.email}. They can log in with the new password now.`);
}
await mongoose.disconnect();
