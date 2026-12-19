export class BudgetExceededError extends Error {
  readonly status = 402;
  constructor(
    message = 'Monthly organization API budget cap exceeded.',
    public readonly remainingMicroUsd = 0,
    public readonly requiredMicroUsd = 0
  ) {
    super(message);
    this.name = 'BudgetExceededError';
  }
}

export class ForbiddenRoleError extends Error {
  readonly status = 403;
  constructor(message = 'Forbidden: Agency role required for this operation.') {
    super(message);
    this.name = 'ForbiddenRoleError';
  }
}

export class CircuitOpenError extends Error {
  constructor(
    public readonly circuitKey: string,
    message = `Circuit breaker open for ${circuitKey}`
  ) {
    super(message);
    this.name = 'CircuitOpenError';
  }
}

export class LiveSerpForbiddenError extends Error {
  constructor(
    message = 'DataForSEO SERP Live mode is strictly forbidden in automated/scheduled jobs. Use Standard Queue.'
  ) {
    super(message);
    this.name = 'LiveSerpForbiddenError';
  }
}

export class UnsafeEnvConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeEnvConfigError';
  }
}
