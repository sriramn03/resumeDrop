import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: { bodySizeLimit: "10mb" },
  },
  outputFileTracingIncludes: {
    "/api/baseline": ["./resume.tex", "./mike.tex"],
    "/api/baseline-pdf": ["./resume.tex", "./mike.tex"],
    "/api/tailor": ["./resume.tex", "./mike.tex"],
  },
};

export default nextConfig;
