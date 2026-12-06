export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

/** The fake: keeps what would have been sent so tests and the reminder log can read it. A real provider waits on the operator. */
export interface FakeEmailSender extends EmailSender {
  readonly sent: readonly EmailMessage[];
}

export function createFakeEmailSender(): FakeEmailSender {
  const sent: EmailMessage[] = [];
  return {
    sent,
    async send(message) {
      sent.push({ ...message });
    },
  };
}

let shared: FakeEmailSender | null = null;

/** Returns the fake sender. No customer data leaves the machine (D8). */
export function resolveEmailSender(): EmailSender {
  shared ??= createFakeEmailSender();
  return shared;
}
