import * as io from '@actions/io'
import * as exec from '@actions/exec'
import type { PullRequest } from '@octokit/webhooks-types'

/**
 * Asynchronously executes a git command, returning a promise containing its cmd output.
 * Errors and Outputs are logged in the console.
 * The result ExecOutput has its stderr and stdout trimmed for easier consumption
 * @param params
 * @return Promise<CommandResult>
 */
export async function gitExec(params: string[]): Promise<CommandResult> {
    const stdout: string[] = []
    const stderr: string[] = []
    const options = {
        listeners: {
            stdout: (data: Buffer) => {
                stdout.push(data.toString())
            },
            stderr: (data: Buffer) => {
                stderr.push(data.toString())
            }
        },
        ignoreReturnCode: true
    }
    const gitPath = await io.which('git')
    const exitCode = await exec.exec(gitPath, params, options)
    const result = new CommandResult()
    result.exitCode = exitCode
    result.stdout = stdout.join('')
    result.stderr = stderr.join('')
    if (result.exitCode !== 0) {
        console.error(`Git command error. ExitCode: ${result.exitCode}.`)
    }
    result.stdout = result.stdout.trim()
    result.stderr = result.stderr.trim()
    return result
}

export class CommandResult {
    stdout = ''
    stderr = ''
    exitCode = 0
}

export async function fastForwardSubmodules(
    tempBranchName: string,
    submodulesTargetBranch: string,
    mergedPR: PullRequest
): Promise<void> {
    await gitExec(['checkout', '-b', tempBranchName])
    await gitExec([
        'submodule',
        'foreach',
        'git',
        'checkout',
        submodulesTargetBranch
    ])
    await gitExec([
        'submodule',
        'foreach',
        'git',
        'pull',
        'origin',
        submodulesTargetBranch
    ])
    await gitExec(['add', '.'])
    await gitExec([
        'commit',
        '-m',
        `Update submodules to latest from ${submodulesTargetBranch}`,
        '--allow-empty'
    ])
    const commitSha = mergedPR.merge_commit_sha
    if (commitSha == null) {
        throw Error('Unable to resolve merge commit reference')
    }
    const lastCommitMessage = (
        await gitExec(['log', '--format=%B', '-n', '1', commitSha])
    ).stdout
    await gitExec(['reset', '--soft', 'HEAD~2'])
    await gitExec(['commit', '-m', lastCommitMessage])
}

export async function configureGitUser(
    commitAuthorName: string,
    commitAuthorEmail: string
): Promise<void> {
    await gitExec(['config', 'user.name', `"${commitAuthorName}"`])
    await gitExec(['config', 'user.email', `"${commitAuthorEmail}"`])
}

export async function cherryPickChangesToNewBranch(
    mergedPR: PullRequest,
    targetBranch: string,
    newBranchName: string,
    hasSubmodule: boolean
): Promise<boolean> {
    const commitSha = mergedPR.merge_commit_sha
    if (commitSha == null) {
        throw Error('Unable to resolve merge commit reference')
    }
    const originalAuthor = (
        await gitExec(['log', '-1', "--pretty=format:'%an <%ae>'", commitSha])
    ).stdout

    const cherryPickCommit = (await gitExec(['rev-parse', 'HEAD'])).stdout
    await gitExec(['checkout', targetBranch])
    await gitExec(['checkout', '-b', newBranchName])
    const cherryPickResult = await gitExec(['cherry-pick', cherryPickCommit])
    const hasConflicts = cherryPickResult.stdout.includes('CONFLICT')
    if (!hasConflicts && (await isEmptyCherryPickInProgress())) {
        // The changes are already part of the target branch
        await gitExec(['cherry-pick', '--skip'])
        return false
    }
    if (hasConflicts) {
        await gitExec(['add', '.'])
        let message = 'Commit with unresolved merge conflicts'
        if (hasSubmodule) {
            message = `${message} outside of submodules`
        }
        await gitExec(['commit', '--author', originalAuthor, '-am', message])
    } else {
        await gitExec([
            'commit',
            '--author',
            originalAuthor,
            '--amend',
            '--no-edit'
        ])
    }
    // Push new branch - TODO: Check for failure and abort early
    const result = await gitExec(['push', 'origin', newBranchName])
    if (result.exitCode !== 0) {
        throw new Error(
            `Failure to push changes to ${newBranchName}. Exit code: ${result.exitCode}; Message: ${result.stderr}`
        )
    }
    return true
}

/**
 * Whether git stopped in the middle of a cherry-pick that would produce an
 * empty commit, i.e. the changes are already present on the current branch.
 */
async function isEmptyCherryPickInProgress(): Promise<boolean> {
    const inProgress = await gitExec([
        'rev-parse',
        '--verify',
        '--quiet',
        'CHERRY_PICK_HEAD'
    ])
    if (inProgress.exitCode !== 0) {
        return false
    }
    const stagedChanges = await gitExec(['diff', '--cached', '--quiet'])
    return stagedChanges.exitCode === 0
}
