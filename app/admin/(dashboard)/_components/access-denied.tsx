import { ShieldAlert } from "lucide-react";

export function AccessDenied() {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#E4E1DA] bg-white p-16 text-center">
      <ShieldAlert className="mb-3 h-8 w-8 text-[#8A8598]" />
      <div className="text-[14px] font-bold">You don&apos;t have access to this page</div>
      <p className="mt-1 text-[12.5px] text-[#8A8598]">Ask an admin to grant your role the required permission.</p>
    </div>
  );
}
