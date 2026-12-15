import { describe, expect, test } from "vitest";
import { judgeSecurity } from "./judgeSecurity";
import { EXPECTED_IPTABLES, SSH_FAIL_THRESHOLD } from "../config/baseline";
import { type SecurityPayload } from "@/features/monitoring-ingest";

/** (kind, status) 로 verdict 를 뽑는 헬퍼 — 순서에 의존하지 않기 위해. */
const HOST = "home-server";

function byKind(payload: SecurityPayload, kind: string) {
  const v = judgeSecurity(payload, HOST).find((x) => x.kind === kind);
  if (!v) throw new Error(`verdict 없음: ${kind}`);
  return v;
}

describe("judgeSecurity — 관측 공백", () => {
  test("빈 payload 에도 5종 verdict 를 모두 생성한다", () => {
    // 관측치가 없다고 verdict 를 건너뛰면 check_results 에 새 행이 안 생겨
    // 보드에 이전 상태가 남는다 (관측 공백이 정상으로 보이는 미탐).
    const verdicts = judgeSecurity({}, HOST);
    expect(verdicts).toHaveLength(5);
    expect(verdicts.every((v) => v.status === "unknown")).toBe(true);
    expect(new Set(verdicts.map((v) => v.kind))).toEqual(
      new Set(["iptables", "fail2ban", "ufw", "portdrift", "sshfail"]),
    );
  });

  test("target 은 호스트별로 갈린다 (보드 행 충돌 방지)", () => {
    // check_results 현재 상태는 (kind, target) 최신 행이다. target 이 kind 와 같으면
    // collector 없는 호스트의 unknown 이 정상 호스트의 판정을 덮어쓴다.
    const a = judgeSecurity({}, "home-server").map((v) => v.target);
    const b = judgeSecurity({}, "krdn-lenovo").map((v) => v.target);
    expect(a.some((t) => b.includes(t))).toBe(false);
    expect(a).toContain("home-server:iptables");
  });

  test("observed:false 는 unknown 이고 reason 을 detail 에 싣는다", () => {
    const v = byKind(
      { fail2ban: { observed: false, reason: "permission-denied" } },
      "fail2ban",
    );
    expect(v.status).toBe("unknown");
    expect(v.detail.reason).toBe("permission-denied");
  });
});

describe("judgeSecurity — iptables (인터넷 방어선)", () => {
  test("체인 삭제(present:false)는 unknown 이 아니라 critical", () => {
    // 관측 실패와 체인 삭제를 뭉개면 방어선 소멸에 관제가 침묵한다.
    const v = byKind(
      { iptables: { observed: true, present: false } },
      "iptables",
    );
    expect(v.status).toBe("critical");
    expect(v.detail.present).toBe(false);
  });

  test("권한 실패는 critical 이 아니라 unknown", () => {
    const v = byKind(
      { iptables: { observed: false, reason: "permission-denied" } },
      "iptables",
    );
    expect(v.status).toBe("unknown");
  });

  test("기대값과 일치하면 ok", () => {
    const v = byKind(
      {
        iptables: {
          observed: true,
          present: true,
          ruleCount: EXPECTED_IPTABLES.ruleCount,
          specHash: EXPECTED_IPTABLES.specHash,
        },
      },
      "iptables",
    );
    expect(v.status).toBe("ok");
  });

  test("규칙 수는 같아도 해시가 다르면 critical (내용 변조)", () => {
    const v = byKind(
      {
        iptables: {
          observed: true,
          present: true,
          ruleCount: EXPECTED_IPTABLES.ruleCount,
          specHash: "tampered-hash",
        },
      },
      "iptables",
    );
    expect(v.status).toBe("critical");
    expect(v.title).toContain("내용 변경");
  });

  test("규칙 수가 다르면 critical", () => {
    const v = byKind(
      {
        iptables: {
          observed: true,
          present: true,
          ruleCount: EXPECTED_IPTABLES.ruleCount - 1,
          specHash: EXPECTED_IPTABLES.specHash,
        },
      },
      "iptables",
    );
    expect(v.status).toBe("critical");
    expect(v.title).toContain("규칙 수 변경");
  });
});

describe("judgeSecurity — fail2ban", () => {
  test("sshd jail 이 있으면 ok", () => {
    const v = byKind(
      { fail2ban: { observed: true, jails: ["sshd", "nginx-limit"] } },
      "fail2ban",
    );
    expect(v.status).toBe("ok");
  });

  test("jail 이 여럿이어도 sshd 가 빠지면 warning", () => {
    // 개수만 보면(jailCount>0) sshd 이탈을 놓친다.
    const v = byKind(
      { fail2ban: { observed: true, jails: ["nginx-limit", "recidive"] } },
      "fail2ban",
    );
    expect(v.status).toBe("warning");
    expect(v.detail.missing).toEqual(["sshd"]);
  });
});

describe("judgeSecurity — ufw", () => {
  test("inactive 는 critical", () => {
    expect(
      byKind({ ufw: { observed: true, active: false } }, "ufw").status,
    ).toBe("critical");
  });
  test("active 는 ok", () => {
    expect(
      byKind({ ufw: { observed: true, active: true } }, "ufw").status,
    ).toBe("ok");
  });
});

describe("judgeSecurity — 포트 드리프트", () => {
  test("허용목록 밖 소켓이 등장하면 warning", () => {
    const v = byKind(
      { ports: { observed: true, entries: ["tcp:0.0.0.0:9999"] } },
      "portdrift",
    );
    expect(v.status).toBe("warning");
    expect(v.detail.unexpected).toEqual(["tcp:0.0.0.0:9999"]);
  });

  test("bind 주소만 넓어져도(127.0.0.1→0.0.0.0) 잡는다", () => {
    // 포트 번호만 비교하면 노출 확대를 놓친다 — 튜플 비교의 존재 이유.
    const loopbackOnly = byKind(
      { ports: { observed: true, entries: ["tcp:127.0.0.1:5434"] } },
      "portdrift",
    );
    const exposed = byKind(
      { ports: { observed: true, entries: ["tcp:0.0.0.0:5434"] } },
      "portdrift",
    );
    // 두 항목은 서로 다른 튜플이므로 허용목록 판정이 독립적이다.
    expect(loopbackOnly.detail.unexpected).not.toEqual(
      exposed.detail.unexpected,
    );
  });

  test("빈 목록은 위반 없음 (사라진 포트는 무이벤트)", () => {
    const v = byKind({ ports: { observed: true, entries: [] } }, "portdrift");
    expect(v.status).toBe("ok");
  });

  test("Phase 1-A/1-B: gons-dashboard·ai-signalcraft·news-sentiment 루프백 포트 8종은 허용된다", () => {
    const allowedLoopback = [
      "tcp:127.0.0.1:3010",
      "tcp:127.0.0.1:3020",
      "tcp:127.0.0.1:3300",
      "tcp:127.0.0.1:3401",
      "tcp:127.0.0.1:5433",
      "tcp:127.0.0.1:5438",
      "tcp:127.0.0.1:5440",
      "tcp:127.0.0.1:8000",
    ];
    const v = byKind(
      {
        ports: {
          observed: true,
          entries: allowedLoopback,
        },
      },
      "portdrift",
    );
    expect(v.status).toBe("ok");
  });

  test("Phase 1-A/1-B: 루프백 전환 포트 8종의 0.0.0.0/[::] 재노출 및 제거된 Redis 포트 3종(6380/6385/6390) 리스닝은 warning으로 탐지한다", () => {
    const regressed = [
      "tcp:0.0.0.0:3010",
      "tcp:[::]:3010",
      "tcp:0.0.0.0:3020",
      "tcp:[::]:3020",
      "tcp:0.0.0.0:3300",
      "tcp:[::]:3300",
      "tcp:0.0.0.0:3401",
      "tcp:[::]:3401",
      "tcp:0.0.0.0:5433",
      "tcp:[::]:5433",
      "tcp:0.0.0.0:5438",
      "tcp:[::]:5438",
      "tcp:0.0.0.0:5440",
      "tcp:[::]:5440",
      "tcp:0.0.0.0:8000",
      "tcp:[::]:8000",
      "tcp:0.0.0.0:6380",
      "tcp:[::]:6380",
      "tcp:127.0.0.1:6380",
      "tcp:0.0.0.0:6385",
      "tcp:[::]:6385",
      "tcp:127.0.0.1:6385",
      "tcp:0.0.0.0:6390",
      "tcp:[::]:6390",
      "tcp:127.0.0.1:6390",
    ];
    const v = byKind(
      { ports: { observed: true, entries: regressed } },
      "portdrift",
    );
    expect(v.status).toBe("warning");
    expect(v.detail.unexpected).toEqual(regressed);
  });
});

describe("judgeSecurity — SSH 실패", () => {
  test("임계 이하는 ok", () => {
    const v = byKind(
      { sshFail: { observed: true, failCount1h: SSH_FAIL_THRESHOLD } },
      "sshfail",
    );
    expect(v.status).toBe("ok");
  });

  test("임계 초과는 warning", () => {
    const v = byKind(
      { sshFail: { observed: true, failCount1h: SSH_FAIL_THRESHOLD + 1 } },
      "sshfail",
    );
    expect(v.status).toBe("warning");
  });
});
