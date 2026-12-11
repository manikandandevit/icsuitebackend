import nodemailer from "nodemailer";
import { env } from "../config/env.js";
import { ApiError } from "./ApiError.js";

function getTransporter() {
  if (!env.smtp.user || !env.smtp.pass) {
    throw ApiError.internal("SMTP is not configured. Set SMTP_USER and SMTP_PASS in backend/.env");
  }
  return nodemailer.createTransport({
    host: env.smtp.host,
    port: env.smtp.port,
    secure: env.smtp.port === 465,
    auth: {
      user: env.smtp.user,
      pass: env.smtp.pass,
    },
  });
}

export async function sendPasswordResetOtpEmail(to, otp) {
  const transporter = getTransporter();
  await transporter.sendMail({
    from: env.smtp.from,
    to,
    subject: "CSuite Password Reset OTP",
    text: `Your CSuite password reset code is: ${otp}. It expires in 10 minutes. If you did not request this, ignore this email.`,
    html: `
      <div style="font-family: Arial, sans-serif; color: #3E2723; max-width: 480px;">
        <h2 style="margin-bottom: 8px;">Password Reset Request</h2>
        <p>Use the following 6-digit code to reset your CSuite password:</p>
        <div style="font-size: 28px; font-weight: bold; letter-spacing: 6px; padding: 14px 20px; background: #F5EFEA; border-radius: 6px; display: inline-block; margin: 12px 0;">
          ${otp}
        </div>
        <p style="font-size: 13px; color: #6D4C41;">This code expires in 10 minutes. If you didn't request this, you can safely ignore this email.</p>
      </div>
    `,
  });
}

export async function sendAgentAlertEmail(to, subject, body) {
  const transporter = getTransporter();
  await transporter.sendMail({
    from: env.smtp.from,
    to,
    subject: subject || "iC-Suite Agent Alert",
    text: body,
  });
}
