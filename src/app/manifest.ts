import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Luyện Thi Kiến Trúc & Mỹ Thuật',
    short_name: 'Luyện Thi',
    lang: 'vi',
    start_url: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#7c5cfc',
    icons: [192, 512].map(size => ({
      src: `/portal-${size}.png`, sizes: `${size}x${size}`, type: 'image/png',
    })),
  };
}
