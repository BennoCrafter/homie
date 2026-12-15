// Stack tiles come in slice 2; for now the host at a glance.
import { HostStrip } from "../components/HostStrip";

export function Dashboard() {
  return (
    <div class="flex flex-col gap-6">
      <h1 class="text-2xl font-extrabold tracking-tight">Dashboard</h1>
      <HostStrip />
    </div>
  );
}
