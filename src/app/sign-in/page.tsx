import type { Metadata } from 'next';
import { SignInScreen } from '@/components/SignInScreen';

export const metadata: Metadata = { title: 'Sign in · Habits' };

export default function SignInPage() {
  return <SignInScreen />;
}
