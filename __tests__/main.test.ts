/**
 * Unit tests for the action's main functionality, src/main.ts
 *
 * These should be run as if the action was called from a workflow.
 * Specifically, the inputs listed in `action.yml` should be set as environment
 * variables following the pattern `INPUT_<INPUT_NAME>`.
 */
import { jest } from '@jest/globals'

const getInput = jest.fn<(name: string) => string>()
const setFailed = jest.fn<(message: string | Error) => void>()
const setOutput = jest.fn<(name: string, value: unknown) => void>()

jest.unstable_mockModule('@actions/core', () => ({
    getInput,
    setFailed,
    setOutput
}))

// TODO: Add further testing with a mocked PR payload
jest.unstable_mockModule('@actions/github', () => ({
    context: { payload: {}, repo: { owner: 'wireapp', repo: 'test' } },
    getOctokit: jest.fn()
}))

const { run } = await import('../src/main.js')

describe('action', () => {
    it('does not run if it is not a pr', async () => {
        getInput.mockImplementation(name =>
            name === 'target-branch' ? 'main' : ''
        )

        await run()

        expect(setFailed).toHaveBeenCalledWith(
            expect.stringContaining('merged-pr event')
        )
    })
})
