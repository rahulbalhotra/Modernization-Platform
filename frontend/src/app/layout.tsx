import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { TopNav } from "@/components/TopNav";
import { loadGraphData } from "@/lib/graph-data";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Modernization Platform",
  description: "Enterprise architecture graph intelligence & Neo assistant",
};

export const dynamic = "force-dynamic";

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  let source: "neo4j" | "csv" = "csv";
  try {
    const data = await loadGraphData();
    source = data.source;
  } catch {
    source = "csv";
  }

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col bg-zinc-50 text-zinc-900">
        <TopNav source={source} />
        <main className="flex-1">{children}</main>
      </body>
    </html>
  );
}
