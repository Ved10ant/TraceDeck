import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TraceDeck — Developer-First API Observability & Incident Management",
  description:
    "Monitor API availability, measure tail latency (P50/P95/P99), prevent SSRF attacks at connect-time, and manage incidents without duplicate noise.",
  keywords: [
    "API monitoring",
    "Observability",
    "Incident management",
    "SSRF defense",
    "Uptime monitor",
    "BullMQ",
    "Developer tools",
  ],
  authors: [{ name: "Vedant Dighe" }],
  openGraph: {
    title: "TraceDeck — Monitor. Detect. Investigate. Resolve.",
    description:
      "Developer-first API observability and incident management SaaS with connect-time SSRF defense and deduplicated state machines.",
    type: "website",
    url: "https://github.com/Ved10ant/TraceDeck",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
      </head>
      <body className="font-sans antialiased selection:bg-cta/20 selection:text-cta">
        {children}
      </body>
    </html>
  );
}
