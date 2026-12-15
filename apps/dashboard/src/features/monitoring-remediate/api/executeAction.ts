// 조치 실행 디스패치 (이슈 #352).
// docker-socket-proxy 최소권한 정책(CONTAINERS=1, ALLOW_START/STOP/RESTARTS=1, EXEC=0, IMAGES=0)에 맞춰
// 컨테이너 재시작만 허용하고, 호스트 권한 상승·파괴 위험이 있는 image prune 및 docker exec는 차단한다.
import "server-only";
import { executeContainerAction } from "@/features/container-actions/api/executeContainerAction";
import { type RemediationAction } from "../config/policies";

/** 감사 로그에서 사람 조치와 구분하기 위한 actor. */
export const REMEDIATE_ACTOR = "system:auto-remediate";

/**
 * 선택된 자동 복구 조치를 실행한다.
 * 프록시 보안 정책상 차단된 조치(`prune-images`, `raise-redis-maxmemory`)는
 * Docker CLI를 호출하지 않고 명시적 거부 사유를 반환해 감사 로그(`remediation_attempts`)에 남긴다.
 */
export async function executeAction(
  action: RemediationAction,
  hostContext?: string,
): Promise<{ ok: boolean; message?: string }> {
  void hostContext;
  switch (action.kind) {
    case "restart-container": {
      const r = await executeContainerAction(
        "restart",
        {
          hostId: action.hostId,
          containerId: action.containerId,
          containerName: action.containerName,
        },
        REMEDIATE_ACTOR,
      );
      return r.ok ? { ok: true } : { ok: false, message: r.code };
    }
    case "prune-images": {
      return {
        ok: false,
        message:
          "보안 정책(docker-socket-proxy IMAGES=0)으로 인해 컨테이너 내부 이미지 정리가 비활성화되었습니다.",
      };
    }
    case "raise-redis-maxmemory": {
      return {
        ok: false,
        message:
          "보안 정책(docker-socket-proxy EXEC=0)으로 인해 컨테이너 내부 docker exec 실행이 비활성화되었습니다.",
      };
    }
  }
}
