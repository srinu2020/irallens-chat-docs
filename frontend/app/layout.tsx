import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Chat With Your Documents",
  description: "Upload your documents and ask questions about them.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="bg-slate-50 text-slate-900 min-h-screen">{children}</body>
    </html>
  );
}
