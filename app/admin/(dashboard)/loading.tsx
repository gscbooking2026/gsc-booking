import { BrandLoader } from "./_components/brand-loader";

export default function DashboardLoading() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F5F6F8]">
      <BrandLoader label="The Grand Sports Center" />
    </div>
  );
}
