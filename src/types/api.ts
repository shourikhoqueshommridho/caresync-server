export interface ApiSuccessResponse<T> {
  success: true;
  message: string;
  data: T;
}

export interface ApiErrorResponse {
  success: false;
  message: string;
  error: {
    code: string;
    details?: string;
  };
}

export type HealthStatus = "ok" | "degraded";

export interface HealthCheckData {
  status: HealthStatus;
  service: string;
  environment: string;
  database: {
    status: string;
  };
  timestamp: string;
  uptimeSeconds: number;
}
