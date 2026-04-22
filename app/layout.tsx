import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ResumeDrop",
  description: "Drop a JD, get a subtly tailored ATS-friendly resume.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
