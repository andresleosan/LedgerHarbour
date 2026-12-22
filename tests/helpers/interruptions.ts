import type { AuditEvent, OnboardingRepository } from "../../src/modules/tenancy/business-service";

/** The same repository, whose `method` runs `first` before itself, once: what somebody else does at that very moment. */
export function interrupted<T extends object>(target: T, method: keyof T, first: () => Promise<unknown>): T {
  let pending = true;
  return new Proxy(target, {
    get(object, property) {
      const value = Reflect.get(object, property, object) as unknown;
      if (typeof value !== "function") return value;
      if (property !== method) return value.bind(object);
      return async (...args: unknown[]) => {
        if (pending) {
          pending = false;
          await first();
        }
        return value.apply(object, args);
      };
    },
  });
}

/** The tenancy repository that refuses to write one type of audit event, inside its transactions too. */
export function refusingAudit(tenancy: OnboardingRepository, type: string): OnboardingRepository {
  return new Proxy(tenancy, {
    get(object, property) {
      const value = Reflect.get(object, property, object) as unknown;
      if (property === "transaction") return <T>(operation: (repository: OnboardingRepository) => Promise<T>) => object.transaction((inner) => operation(refusingAudit(inner, type)));
      if (property === "appendAuditEvent") {
        return async (event: Omit<AuditEvent, "id" | "createdAt">) => {
          if (event.type === type) throw new Error("the audit could not be written");
          return object.appendAuditEvent(event);
        };
      }
      return typeof value === "function" ? value.bind(object) : value;
    },
  });
}
