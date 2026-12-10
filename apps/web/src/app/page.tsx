"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { api } from "@/lib/api";

export default function Home() {
  const router = useRouter();
  useEffect(() => {
    api.me().then(() => router.replace("/chat")).catch(() => router.replace("/signup"));
  }, [router]);
  return null;
}
