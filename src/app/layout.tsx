import type { Metadata } from "next";
import { Inter } from "next/font/google";
import Script from "next/script";
import "./globals.css";
import { ThemeProvider } from "@/components/providers";

const inter = Inter({ subsets: ["latin"], variable: "--font-sans" });

export const metadata: Metadata = {
  title: "NoteApp",
  description: "A modern, secure personal note-taking application",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <Script
          id="turbopack-polyfill"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html: `
              // Turbopack __name polyfill for Cloudflare Workers - must run before Turbopack runtime
              if (typeof window !== "undefined" && typeof window.__name === "undefined") {
                window.__name = function(target, value) {
                  try { Object.defineProperty(target, "name", { value, configurable: true }); } catch (e) {}
                  return target;
                };
              }
            `,
          }}
        />
      </head>
      <body className={`${inter.variable} font-sans antialiased`}>
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
