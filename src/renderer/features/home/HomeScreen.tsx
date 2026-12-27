import { AccountsCard } from "@/renderer/features/accounts/AccountsCard";
import { AddAccountModal } from "@/renderer/features/accounts/AddAccountModal";
import { ConnectionCard } from "@/renderer/features/home/connection/ConnectionCard";
import { CapturesCard } from "./CapturesCard";
import { HomeMasthead } from "./HomeMasthead";

export function HomeScreen() {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-[1120px] flex-col px-5 pb-5 pt-6 sm:px-8 sm:pt-8">
        <HomeMasthead />

        <div className="mt-6 grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
          <section className="min-w-0 lg:col-span-7" aria-label="Connection">
            <ConnectionCard />
          </section>
          <section className="min-w-0 lg:col-span-5" aria-label="Accounts">
            <AccountsCard />
          </section>
        </div>

        <section className="mt-4" aria-label="Captures">
          <CapturesCard />
        </section>

        <footer className="mt-auto pt-6 text-center font-minecraft text-label leading-relaxed text-cream-faint">
          Local proxy · captured packets stay on this machine unless you save or export them.
        </footer>
      </div>

      <AddAccountModal />
    </div>
  );
}
