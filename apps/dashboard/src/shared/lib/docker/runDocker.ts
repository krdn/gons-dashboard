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
 * `process.env.DOCKER_HOST`가 비어 있지 않으면 `--context` 플래그를 생략해
 * 소켓 프록시(`DOCKER_HOST=tcp://docker-socket-proxy:2375`)로 라우팅한다.
 */
export async function runDocker(
  context: string,
  args: string[],
  opts: RunDockerOpts = {},
): Promise<string> {
  const timeout = opts.timeoutMs ?? env.DOCKER_CMD_TIMEOUT_MS;
  const dockerHost = process.env.DOCKER_HOST?.trim();
  const cliArgs = dockerHost ? args : ["--context", context, ...args];
  const { stdout } = await runExecFile("docker", cliArgs, {
    timeout,
    maxBuffer: 4 * 1024 * 1024,
  });
  return stdout;
}
