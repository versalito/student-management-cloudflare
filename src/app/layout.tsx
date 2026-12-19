import type { Metadata } from 'next';
import '@fontsource-variable/plus-jakarta-sans';
import './globals.css';
import { AppProvider } from '@/context/AppContext';
import { ToastProvider } from '@/components/ui/Toast';
import { PortalScroll } from '@/components/common/PortalScroll';
import { Sidebar } from '@/components/common/Sidebar';
import { BottomNav } from '@/components/common/BottomNav';

export const metadata: Metadata = {
  appleWebApp: { capable: true, title: 'Luyện Thi' },
  icons: { apple: '/portal-192.png' },
  title: 'Quản Lý Luyện Thi Kiến Trúc & Mỹ Thuật',
  description: 'Hệ thống quản lý luyện thi kiến trúc và mỹ thuật',
};

export const viewport = {
  themeColor: '#7c5cfc',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover' as const,
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="vi">
      <body className="bg-background min-h-screen text-foreground antialiased">
        <AppProvider>
          <PortalScroll />
          <ToastProvider>
            <div className="flex min-h-screen">
              <Sidebar />
              <div className="flex-1 flex flex-col min-w-0 pb-16 md:pb-0">
                {children}
              </div>
              <BottomNav />
            </div>
          </ToastProvider>
        </AppProvider>
      </body>
    </html>
  );
}
