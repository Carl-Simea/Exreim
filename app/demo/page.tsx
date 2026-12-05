import type { Metadata } from "next";
import Stage from "./Stage";

export const metadata: Metadata = { title: "Live demo · Exreim" };

export default function DemoPage() {
  return <Stage />;
}
