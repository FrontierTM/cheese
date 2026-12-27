import { AnimatedCheeseMark, CheeseWordmark } from "@/branding";

export function SplashScreen() {
  return (
    <div
      className="flex h-full flex-col items-center justify-center px-6"
      role="status"
      aria-live="polite"
    >
      <AnimatedCheeseMark size={56} playing title="Cheese" />
      <div className="mt-6">
        <CheeseWordmark height={44} title="Cheese" />
      </div>
      <p className="mt-1.5 font-minecraft text-body text-cream-dim">
        Starting the packet workbench…
      </p>
      <span className="sr-only">Loading Cheese</span>
    </div>
  );
}
