import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect } from "react";
import { Toaster } from "@/renderer/components/ui/feedback/Toaster";
import { CaptureTransferModalHost } from "@/renderer/features/transfer/capture/CaptureTransferModal";
import { TitleBar } from "./components/layout/TitleBar";
import { BootErrorScreen } from "./features/boot/BootErrorScreen";
import { SplashScreen } from "./features/boot/SplashScreen";
import { ErrorModalHost } from "./features/errors/ErrorModal";
import { HomeScreen } from "./features/home/HomeScreen";
import { MonitorScreen } from "./features/monitor/MonitorScreen";
import { TransferRequestHost } from "./features/transfer/TransferRequestModal";
import { useAppStore } from "./store/appStore";

export function App() {
  const bootStatus = useAppStore((state) => state.bootStatus);
  const view = useAppStore((state) => state.view);
  const bootstrap = useAppStore((state) => state.bootstrap);
  const reduceMotion = useReducedMotion() === true;

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const stageKey = bootStatus === "ready" ? (view === "monitor" ? "monitor" : "home") : bootStatus;
  const fade = { duration: reduceMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] as const };

  return (
    <div className="app-canvas flex h-full flex-col overflow-hidden text-cream">
      <TitleBar />

      <div className="relative min-h-0 flex-1 overflow-hidden">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={stageKey}
            className="h-full"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fade}
          >
            {bootStatus === "loading" ? <SplashScreen /> : null}
            {bootStatus === "error" ? <BootErrorScreen /> : null}
            {bootStatus === "ready" && (view === "monitor" ? <MonitorScreen /> : <HomeScreen />)}
          </motion.div>
        </AnimatePresence>
      </div>

      <TransferRequestHost />
      <CaptureTransferModalHost />
      <ErrorModalHost />
      <Toaster />
    </div>
  );
}
