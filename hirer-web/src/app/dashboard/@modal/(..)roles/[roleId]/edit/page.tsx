'use client';
import { useRouter } from 'next/navigation';
import EditRolePage from '@/app/roles/[roleId]/edit/page';

export default function InterceptedEditRole({ params }: { params: { roleId: string } }) {
  const router = useRouter();

  return (
    <div className="fixed inset-0 z-50 bg-white overflow-y-auto">
      <header className="h-[52px] border-b flex items-center justify-between px-6 sticky top-0 bg-white z-10" style={{ borderColor: 'var(--border, rgba(0,0,0,0.08))' }}>
        <button
          className="text-sm text-gray-500 bg-transparent border-none cursor-pointer"
          onClick={() => router.back()}
        >
          ← Back to dashboard
        </button>
        <span className="text-xs text-gray-400">Edit role</span>
      </header>
      <EditRolePage params={params} />
    </div>
  );
}
