import { AsyncLocalStorage } from 'node:async_hooks';

export interface ActiveExecutionContext {
  testId?: string;
  modelOperation?: string;
  sqlCapturedCount?: { count: number };
  insidePoolQuery?: boolean;
  insideRedisSend?: boolean;
}

const GLOBAL_CTX_SYMBOL = Symbol.for('queryguard.contextState');

interface GlobalContextState {
  storage: AsyncLocalStorage<ActiveExecutionContext>;
  fallbackTestId?: string;
  testIdResolver?: () => string | undefined;
}

function getGlobalContextState(): GlobalContextState {
  const g = globalThis as Record<symbol, GlobalContextState | undefined>;
  if (!g[GLOBAL_CTX_SYMBOL]) {
    g[GLOBAL_CTX_SYMBOL] = {
      storage: new AsyncLocalStorage<ActiveExecutionContext>(),
    };
  }
  return g[GLOBAL_CTX_SYMBOL]!;
}

const contextState = getGlobalContextState();
const contextStorage = contextState.storage;

export function registerTestIdResolver(resolver: (() => string | undefined) | undefined): void {
  contextState.testIdResolver = resolver;
}

export function setFallbackTestId(testId: string | undefined): void {
  contextState.fallbackTestId = testId;
}

export function getActiveContext(): ActiveExecutionContext | undefined {
  return contextStorage.getStore();
}

export function getActiveTestId(): string {
  const store = contextStorage.getStore();
  if (store?.testId) return store.testId;

  if (contextState.testIdResolver) {
    const resolved = contextState.testIdResolver();
    if (resolved) return resolved;
  }

  if (contextState.fallbackTestId) return contextState.fallbackTestId;
  return '__global__';
}

export function getActiveModelOperation(): string | undefined {
  return contextStorage.getStore()?.modelOperation;
}

export async function runWithTestContext<T>(testId: string, fn: () => Promise<T> | T): Promise<T> {
  const parent = contextStorage.getStore();
  return await contextStorage.run(
    {
      ...parent,
      testId,
    },
    fn
  );
}

export function runWithTestContextSync<T>(testId: string, fn: () => T): T {
  const parent = contextStorage.getStore();
  return contextStorage.run(
    {
      ...parent,
      testId,
    },
    fn
  );
}

export async function withExecutionScope<T>(
  patch: Partial<ActiveExecutionContext>,
  fn: () => Promise<T> | T
): Promise<T> {
  const parent = contextStorage.getStore();
  return await contextStorage.run(
    {
      ...parent,
      ...patch,
    },
    fn
  );
}

export function withExecutionScopeSync<T>(
  patch: Partial<ActiveExecutionContext>,
  fn: () => T
): T {
  const parent = contextStorage.getStore();
  return contextStorage.run(
    {
      ...parent,
      ...patch,
    },
    fn
  );
}
