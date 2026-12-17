export function pollAfter(task: () => Promise<unknown>, delay: number | (() => number)) {
  let timer: ReturnType<typeof setTimeout>;
  let stopped = false;
  const run = async () => {
    try {
      await task();
    } finally {
      if (!stopped) timer = setTimeout(run, typeof delay === "number" ? delay : delay());
    }
  };
  void run();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
