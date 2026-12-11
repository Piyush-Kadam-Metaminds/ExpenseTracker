export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 flex items-center justify-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-600 text-sm font-bold text-white">ET</span>
          <span className="text-lg font-semibold text-slate-900">IT Expense Tracker</span>
        </div>
        {children}
      </div>
    </div>
  );
}
