import type { MetadataRoute } from 'next'

/** Lets browsers install the till as an app with its own window and icon. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'PIZZARO POS',
    short_name: 'PIZZARO',
    id: '/',
    start_url: '/',
    display: 'standalone',
    background_color: '#eef0f4',
    theme_color: '#eef0f4',
    icons: [
      { src: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/brand/icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
