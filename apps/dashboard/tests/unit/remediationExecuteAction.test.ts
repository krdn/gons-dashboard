import { describe, it, expect, vi, beforeEach } from "vitest";

const mockRunDocker = vi.fn();
const mockExecuteContainerAction = vi.fn();

vi.mock("@/shared/lib/docker", () => ({
  runDocker: (...args: unknown[]) => mockRunDocker(...args),
}));

vi.mock("@/features/container-actions/api/executeContainerAction", () => ({
  executeContainerAction: (...args: unknown[]) =>
    mockExecuteContainerAction(...args),
}));

import {
  executeAction,
  REMEDIATE_ACTOR,
} from "@/features/monitoring-remediate/api/executeAction";

describe("executeAction (docker-socket-proxy 최소권한 가드)", () => {
  beforeEach(() => {
    mockRunDocker.mockReset();
    mockExecuteContainerAction.mockReset();
  });

  it("restart-container는 executeContainerAction으로 위임하고 성공 시 ok:true를 반환한다", async () => {
    mockExecuteContainerAction.mockResolvedValue({
      ok: true,
      hostName: "home-server",
    });

    const result = await executeAction(
      {
        kind: "restart-container",
        hostId: "11111111-1111-4111-8111-111111111111",
        containerId: "abcdef012345",
        containerName: "sample-web",
      },
      "default",
    );

    expect(result).toEqual({ ok: true });
    expect(mockExecuteContainerAction).toHaveBeenCalledWith(
      "restart",
      {
        hostId: "11111111-1111-4111-8111-111111111111",
        containerId: "abcdef012345",
        containerName: "sample-web",
      },
      REMEDIATE_ACTOR,
    );
    expect(mockRunDocker).not.toHaveBeenCalled();
  });

  it("restart-container 실패 시 ok:false와 에러 코드를 반환한다", async () => {
    mockExecuteContainerAction.mockResolvedValue({
      ok: false,
      code: "DOCKER_ERROR",
      message: "403 Forbidden",
    });

    const result = await executeAction(
      {
        kind: "restart-container",
        hostId: "11111111-1111-4111-8111-111111111111",
        containerId: "abcdef012345",
        containerName: "sample-web",
      },
      "default",
    );

    expect(result).toEqual({ ok: false, message: "DOCKER_ERROR" });
  });

  it("prune-images는 프록시 IMAGES=0 정책상 docker CLI를 호출하지 않고 사유 메시지를 반환한다", async () => {
    const result = await executeAction(
      {
        kind: "prune-images",
        hostId: "11111111-1111-4111-8111-111111111111",
      },
      "default",
    );

    expect(result.ok).toBe(false);
    expect(result.message).toContain("IMAGES=0");
    expect(mockRunDocker).not.toHaveBeenCalled();
  });

  it("raise-redis-maxmemory는 프록시 EXEC=0 정책상 docker exec를 호출하지 않고 사유 메시지를 반환한다", async () => {
    const result = await executeAction(
      {
        kind: "raise-redis-maxmemory",
        hostId: "11111111-1111-4111-8111-111111111111",
        target: "ais-prod-redis",
        nextBytes: 2147483648,
      },
      "default",
    );

    expect(result.ok).toBe(false);
    expect(result.message).toContain("EXEC=0");
    expect(mockRunDocker).not.toHaveBeenCalled();
  });
});
