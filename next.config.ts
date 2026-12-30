import type { NextConfig } from 'next'

const config: NextConfig = {
  serverExternalPackages: ['pg', '@prisma/client', '@prisma/adapter-pg', 'pdfkit', 'dejavu-fonts-ttf'],
  poweredByHeader: false,
  // Files read at run time, which a serverless build would otherwise leave out.
  outputFileTracingIncludes: { '/**': ['./public/brand/logo.png', './node_modules/dejavu-fonts-ttf/ttf/*.ttf'] },
  devIndicators: false,
  images: { unoptimized: true },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
        ],
      },
    ]
  },
}
export default config
