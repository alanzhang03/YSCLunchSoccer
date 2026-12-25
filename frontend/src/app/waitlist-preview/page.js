import { notFound } from 'next/navigation';
import WaitlistPreview from './WaitlistPreview';

export default function WaitlistPreviewPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <WaitlistPreview />;
}
