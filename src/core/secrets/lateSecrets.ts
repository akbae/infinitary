import type { SecretBroker } from "./brokers";
import type { SecretsSettings } from "./settings";

export class LateSecrets {
  settings: SecretsSettings | undefined;
  private readonly waiting: SecretBroker[] = [];

  register = (broker: SecretBroker): void => {
    if (this.settings) this.settings.registerBroker(broker);
    else this.waiting.push(broker);
  };

  bind(settings: SecretsSettings): void {
    this.settings = settings;
    for (const broker of this.waiting.splice(0)) settings.registerBroker(broker);
  }
}
