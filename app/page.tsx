import FlashSaleApp from '@/components/FlashSaleApp';
import { loadRealDesktopFiles } from '@/lib/load-desktop-files';

export const dynamic = 'force-dynamic';

export default function HomePage() {
  const desktopFiles = loadRealDesktopFiles();
  return <FlashSaleApp desktopFiles={desktopFiles} />;
}
