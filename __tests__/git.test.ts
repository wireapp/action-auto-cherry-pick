/**
 * Integration tests for src/git.ts using real git repositories in a temp dir.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PullRequest } from '@octokit/webhooks-types'
import { cherryPickChangesToNewBranch } from '../src/git.js'

function git(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

function commitFile(cwd: string, file: string, content: string): string {
    writeFileSync(join(cwd, file), content)
    git(cwd, 'add', file)
    git(cwd, 'commit', '-q', '-m', `update ${file}`)
    return git(cwd, 'rev-parse', 'HEAD')
}

describe('cherryPickChangesToNewBranch', () => {
    const originalCwd = process.cwd()
    let tmp: string
    let origin: string
    let repo: string

    beforeEach(() => {
        tmp = mkdtempSync(join(tmpdir(), 'cherry-pick-test-'))
        origin = join(tmp, 'origin.git')
        repo = join(tmp, 'repo')
        git(tmp, 'init', '-q', '--bare', '-b', 'main', origin)
        git(tmp, 'clone', '-q', origin, repo)
        git(repo, 'config', 'user.name', 'Test')
        git(repo, 'config', 'user.email', 'test@example.com')
        commitFile(repo, 'base.txt', 'base\n')
        git(repo, 'push', '-q', 'origin', 'main')
        git(repo, 'push', '-q', 'origin', 'main:develop')
        process.chdir(repo)
    })

    afterEach(() => {
        process.chdir(originalCwd)
        rmSync(tmp, { recursive: true, force: true })
    })

    function mergedPR(sha: string): PullRequest {
        return { merge_commit_sha: sha } as PullRequest
    }

    it('cherry-picks and pushes new changes', async () => {
        const sha = commitFile(repo, 'feature.txt', 'feature\n')

        const hasChanges = await cherryPickChangesToNewBranch(
            mergedPR(sha),
            'develop',
            'feature-cherry-pick',
            false
        )

        expect(hasChanges).toBe(true)
        expect(git(repo, 'rev-list', '--count', 'origin/develop..HEAD')).toBe(
            '1'
        )
        expect(
            git(origin, 'branch', '--list', 'feature-cherry-pick')
        ).toContain('feature-cherry-pick')
    })

    it('skips when the changes are already in the target branch', async () => {
        // Same change lands on develop first, e.g. via an earlier cherry-pick
        git(repo, 'checkout', '-q', 'develop')
        commitFile(repo, 'feature.txt', 'feature\n')
        git(repo, 'push', '-q', 'origin', 'develop')
        git(repo, 'checkout', '-q', 'main')
        const sha = commitFile(repo, 'feature.txt', 'feature\n')

        const hasChanges = await cherryPickChangesToNewBranch(
            mergedPR(sha),
            'develop',
            'feature-cherry-pick',
            false
        )

        expect(hasChanges).toBe(false)
        expect(git(origin, 'branch', '--list', 'feature-cherry-pick')).toBe('')
        // No cherry-pick left in progress
        expect(git(repo, 'status', '--porcelain')).toBe('')
    })
})
