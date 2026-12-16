import type { ConnectConfig } from 'ssh2'
import { describe, expect, it } from 'vitest'
import { applyAgentForwarding } from './SessionManager'

describe('applyAgentForwarding', () => {
  it('leaves agentForward disabled when forwardAgent is omitted or false', () => {
    const omittedConfig: ConnectConfig = { host: 'example.com', port: 22, username: 'deploy' }
    applyAgentForwarding(omittedConfig, { authMethod: 'agent' }, 'linux', '/tmp/agent.sock')
    expect(omittedConfig.agentForward).toBeUndefined()

    const falseConfig: ConnectConfig = { host: 'example.com', port: 22, username: 'deploy' }
    applyAgentForwarding(falseConfig, { authMethod: 'privateKey', forwardAgent: false }, 'win32', undefined)
    expect(falseConfig.agentForward).toBeUndefined()
    expect(falseConfig.agent).toBeUndefined()
  })

  it('enables agentForward while preserving an already configured agent path', () => {
    const config: ConnectConfig = {
      host: 'example.com',
      port: 22,
      username: 'deploy',
      agent: '\\\\.\\pipe\\openssh-ssh-agent'
    }
    applyAgentForwarding(config, { authMethod: 'agent', forwardAgent: true }, 'win32', undefined)
    expect(config.agentForward).toBe(true)
    expect(config.agent).toBe('\\\\.\\pipe\\openssh-ssh-agent')
  })

  it('populates config.agent from Windows OpenSSH pipe or SSH_AUTH_SOCK for key-authenticated sessions', () => {
    const winConfig: ConnectConfig = { host: 'example.com', port: 22, username: 'deploy' }
    applyAgentForwarding(winConfig, { authMethod: 'privateKey', forwardAgent: true }, 'win32', undefined)
    expect(winConfig.agentForward).toBe(true)
    expect(winConfig.agent).toBe('\\\\.\\pipe\\openssh-ssh-agent')

    const linuxConfig: ConnectConfig = { host: 'example.com', port: 22, username: 'deploy' }
    applyAgentForwarding(linuxConfig, { authMethod: 'privateKey', forwardAgent: true }, 'linux', '/tmp/ssh-agent.sock')
    expect(linuxConfig.agentForward).toBe(true)
    expect(linuxConfig.agent).toBe('/tmp/ssh-agent.sock')
  })
})
