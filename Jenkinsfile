// The CI pipeline for Jenkins (CI-02, CI-04), the same steps as .github/workflows/ci.yml on one
// agent: gates, each pack's specs in its shards and each of its lanes, one after another, then the
// merged report, the quality gate and the test-management report. What runs comes from the
// environment of qa-config (`npm run ci:plan`), so no stage names a pack. Every step calls an npm
// script of package.json, apart from the probes of the Node stage;
// scripts/__tests__/ci-files.test.mjs checks it. What an agent needs and how the job is set up:
// docs/guides/jenkins.md.
//
// One QA_RUN_ID covers the whole build. The build has its own compose project, so it never touches
// an application started by hand on the same Docker engine; both publish the same ports, so only
// one of them runs at a time.

import groovy.transform.Field

/** A step with `sh` on a Linux agent and `bat` on a Windows one. */
def shell(Map options = [:], String command) {
  if (isUnix()) {
    return sh(options + [script: command])
  }
  // `@` keeps the command itself out of the output, so returnStdout returns only what it prints.
  return bat(options + [script: "@${command}"])
}

/**
 * A build the weekly timer started, or one asked for with FLAKE_LANE, runs only the weekly work:
 * the cited keys, the flake lane, then the Lighthouse lane.
 */
def flakeBuild() {
  return params.FLAKE_LANE ||
    !currentBuild.getBuildCauses('hudson.triggers.TimerTrigger$TimerTriggerCause').isEmpty()
}

/** The JUnit file of one Playwright step: each step writes its own, the post step publishes all. */
def junitOf(String step) {
  return "QA_JUNIT_REPORT=reports/junit-${step}.xml"
}

/**
 * What the plan has for a job, as lists of words: ['shop', '1/4'] for a shard of the suite,
 * ['shop', 'a11y'] for a lane, ['shop'] for the others. Empty when no pack asks for it.
 */
def planned(String job) {
  String lines = shell(returnStdout: true, "npm run --silent ci:plan -- --list ${job}").trim()
  return lines ? lines.readLines().collect { it.trim().split(' ') as List } : []
}

/** Run one entry of the plan: a failure marks the build failed, and the next entries still run. */
def attempt(String step, String command) {
  withEnv([junitOf(step)]) {
    catchError(buildResult: 'FAILURE', stageResult: 'FAILURE') {
      shell command
    }
  }
}

// Set before the first application starts; the post steps remove them only then.
@Field boolean applicationsStarted = false

pipeline {
  // Parameters exist only after the first build has read this file; until then the label is empty.
  agent { label params.AGENT_LABEL ?: '' }

  parameters {
    string(name: 'AGENT_LABEL', defaultValue: '', description: 'Label of the agent that runs the build; empty means any agent.')
    string(name: 'WORKERS', defaultValue: '', description: 'Playwright workers of each run; empty means the Playwright default. Fewer suit an agent whose browsers are slow.')
    booleanParam(name: 'BROWSER_DEPS', defaultValue: false, description: 'Also install the system packages the browsers need. It needs administrator rights on the agent; once per agent is enough.')
    booleanParam(name: 'FLAKE_LANE', defaultValue: false, description: 'Run only the weekly work: the cited keys, the flake lane, the Lighthouse lane, then the active scan.')
  }

  triggers {
    cron('H 6 * * 1') // weekly: the cited keys, the flake and Lighthouse lanes, the active scan (see flakeBuild)
  }

  options {
    timestamps()
    timeout(time: 120, unit: 'MINUTES')
    disableConcurrentBuilds()
    buildDiscarder(logRotator(numToKeepStr: '20'))
  }

  environment {
    CI = '1'
    QA_ENV = 'ci'
    // jenkins-<job>-<build number>: traceable to this build.
    QA_RUN_ID = "${env.BUILD_TAG}"
    COMPOSE_PROJECT_NAME = 'qa-jenkins'
    // ci:pack gives them to every run that does not fix its own.
    QA_CI_WORKERS = "${params.WORKERS ?: ''}"
  }

  stages {
    stage('Node') {
      steps {
        script {
          String wanted = readFile('.nvmrc').trim()
          String actual = shell(returnStdout: true, 'node -p "process.versions.node.split(\'.\')[0]"').trim()
          if (actual != wanted) {
            error("The agent has Node ${actual}; .nvmrc asks for ${wanted}.")
          }
          // npm must run its scripts with this Node, on this platform. On a Linux agent in WSL the
          // Windows PATH follows the Linux one, and a Windows npm found there runs every `npm run`
          // through cmd.exe, which refuses the workspace's path.
          String platform = shell(returnStdout: true, 'node -p "process.platform"').trim()
          String viaNpm = shell(returnStdout: true, 'npm exec -c "node -p process.platform"').trim()
          if (viaNpm != platform) {
            error("npm does not run its scripts with the agent's Node (${platform}); it printed: " +
              "${viaNpm.take(300)}. Put that Node's npm first on the agent's PATH " +
              '(docs/guides/jenkins.md, "A Linux agent in WSL").')
          }
        }
        // The workspace outlives a build: nothing of the last one reaches this build's report.
        dir('reports') { deleteDir() }
        dir('blob-report') { deleteDir() }
        dir('allure-results') { deleteDir() }
        dir('playwright-report') { deleteDir() }
        dir('test-results') { deleteDir() }
      }
    }

    stage('Install') {
      steps {
        shell 'npm ci --ignore-scripts'
        script {
          if (params.BROWSER_DEPS) {
            shell 'npm run ci:browsers'
          } else {
            shell 'npm run ci:browsers:no-deps'
          }
        }
      }
    }

    stage('Gates') {
      when { expression { !flakeBuild() } }
      steps {
        shell 'npm run gates'
      }
    }

    stage('Suite') {
      when { expression { !flakeBuild() } }
      steps {
        script {
          applicationsStarted = true
          // Each run adds its blob next to the earlier ones instead of emptying the folder.
          withEnv(['QA_BLOB_REPORT=1', 'PWTEST_BLOB_DO_NOT_REMOVE=1']) {
            for (entry in planned('suite')) {
              String shard = entry[1]
              attempt("suite-${entry[0]}-${shard.split('/')[0]}",
                "npm run ci:pack -- --pack ${entry[0]} --shard=${shard}")
            }
          }
        }
      }
    }

    // The packs' applications are the ones the Suite stage started, so the plan puts the
    // destructive lane, which restarts one, last.
    stage('Lanes') {
      when { expression { !flakeBuild() } }
      steps {
        script {
          for (entry in planned('lane')) {
            attempt("${entry[1]}-${entry[0]}",
              "npm run ci:pack -- --pack ${entry[0]} --lane ${entry[1]}")
          }
          // A disposable copy of each pack, which the lane starts and removes in a compose project
          // of its own, never the build's.
          for (entry in planned('zap')) {
            attempt("zap-${entry[0]}", "npm run lanes:zap -- --pack ${entry[0]}")
          }
        }
      }
    }

    stage('Report') {
      when { expression { !flakeBuild() } }
      steps {
        script {
          // Without a pack in the environment nothing ran, and there is nothing to judge.
          if (planned('report')) {
            shell 'npm run ci:merge'
            // No --previous: a build cannot read another one's artifacts without a plugin the agent
            // does not need otherwise, so the web vitals are judged by their budgets (ADR 0018).
            shell 'npm run quality:gate -- --planned .'
          }
        }
      }
      post {
        always {
          script {
            if (fileExists('reports/quality-gate.md')) {
              echo readFile('reports/quality-gate.md')
            }
          }
          // The workspace's local store holds no case, so the run goes to allure-report, which keeps
          // no definitions and reports it whole, as in the GitHub workflow (CI-15).
          script {
            if (planned('report')) {
              catchError(buildResult: 'FAILURE', stageResult: 'FAILURE') {
                withEnv(['QA_TM_PROVIDER=allure-report']) {
                  shell 'npm run tm:report'
                }
              }
            }
          }
        }
      }
    }

    // The tracker keys the gates cannot read, since --offline never reaches a network tracker. With
    // a tracker kept in the repository it says so and skips. A closed key, an unknown one or a
    // tracker that does not answer fails the build without stopping the lanes.
    stage('Cited keys') {
      when { expression { flakeBuild() } }
      steps {
        catchError(buildResult: 'FAILURE', stageResult: 'FAILURE') {
          shell 'npm run cited-status -- --online'
        }
      }
    }

    stage('Flake lane') {
      when { expression { flakeBuild() } }
      steps {
        script {
          applicationsStarted = true
          for (entry in planned('flake')) {
            attempt("flake-${entry[0]}", "npm run ci:pack -- --pack ${entry[0]} --lane flake")
          }
        }
      }
    }

    // The Lighthouse lane (ADR 0012) in the same weekly build; the web vitals lane runs in the
    // Lanes stage of every other build (GATE-15).
    stage('Lighthouse lane') {
      when { expression { flakeBuild() } }
      steps {
        script {
          for (entry in planned('lighthouse')) {
            attempt("lighthouse-${entry[0]}",
              "npm run ci:pack -- --pack ${entry[0]} --lane lighthouse")
          }
        }
      }
    }

    // The active ZAP lane (ADR 0011) in the same weekly build, never in the build of a change. It
    // first proves on an application with defects that it finds them.
    stage('Active scan') {
      when { expression { flakeBuild() } }
      steps {
        script {
          if (planned('attack')) {
            attempt('zap-active-self-check', 'npm run lanes:zap-active -- --self-check')
          }
          for (entry in planned('attack')) {
            attempt("zap-active-${entry[0]}", "npm run lanes:zap-active -- --pack ${entry[0]}")
          }
        }
      }
    }
  }

  post {
    always {
      junit(testResults: 'reports/junit-*.xml', allowEmptyResults: true)
      archiveArtifacts(artifacts: 'playwright-report/**, reports/**, test-results/**', allowEmptyArchive: true)
    }
    cleanup {
      script {
        if (applicationsStarted) {
          shell(returnStatus: true, 'npm run app:down')
        }
      }
    }
  }
}
