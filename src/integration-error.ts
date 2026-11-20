export class IntegrationError extends Error {
  constructor(
    message: string,
    public kind: "auth" | "network" | "protocol" | "permission" = "protocol",
  ) {
    super(message);
  }
}
