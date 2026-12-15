// docker CLI을 execFile로 호출 (shell 보간 절대 금지).
// DOCKER_HOST가 설정된 컨테이너 환경(docker-socket-proxy)에서는 `--context` 인자 전달 시
// DOCKER_HOST 환경변수가 무시되므로 생략하고, 미설정 환경에서만 `--context`를 사용한다.
import "server-only";
import { execFile as execFileCb } from "node:child_process";
import { promisify } from "node:util";
import { env } from "@/shared/config/env";

const runExecFile = promisify(execFileCb);

export type RunDockerOpts = {
  timeoutMs?: number;
};

/**
 * Docker CLI를 셸 보간 없이 안전하게 호출한다.
 * `process.env.DOCKER_HOST`가 비어 있지 않고 기본 컨텍스트(`default` 또는 `env.DOCKER_DEFAULT_CONTEXT`)를
 * 호출할 때만 `--context` 플래그를 생략하고 trim된 `DOCKER_HOST`를 전달해 소켓 프록시로 라우팅한다.
 * 원격 비기본 컨텍스트(`remote-ssh` 등) 호출 시에는 `--context`를 유지하고 자식 `DOCKER_HOST`를 비워 오라우팅을 방지한다.
 */
export async function runDocker(
  context: string,
  args: string[],
  opts: RunDockerOpts = {},
): Promise<string> {
  const timeout = opts.timeoutMs ?? env.DOCKER_CMD_TIMEOUT_MS;
  const dockerHost = process.env.DOCKER_HOST?.trim();
  const isDefaultContext =
    context === "default" || context === env.DOCKER_DEFAULT_CONTEXT;
  const useDockerHost = Boolean(dockerHost) && isDefaultContext;
  const cliArgs = useDockerHost ? args : ["--context", context, ...args];
  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  if (useDockerHost) {
    childEnv.DOCKER_HOST = dockerHost;
  } else {
    delete childEnv.DOCKER_HOST;
  }
  const { stdout } = await runExecFile("docker", cliArgs, {
    timeout,
    maxBuffer: 4 * 1024 * 1024,
    env: childEnv,
  });
  return stdout;
}
