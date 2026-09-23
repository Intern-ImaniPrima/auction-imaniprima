function serializeActor(actor) {
  if (!actor) return null;

  return {
    id: actor.id,
    name: actor.name,
    email: actor.email
  };
}

function serializeResult(run) {
  if (run.scanned === null || run.scanned === undefined) {
    return null;
  }

  return {
    scanned: run.scanned,
    eligible: run.eligible,
    orphaned: run.orphaned,
    planned: run.planned,
    attempted: run.attempted,
    deleted: run.deleted,
    alreadyMissing: run.alreadyMissing,
    failed: run.failed,
    deferred: run.deferred,
    cutoff: run.cutoff
  };
}

function serializeStorageCleanupRun(run) {
  return {
    id: run.id,
    namespace: run.namespace,
    mode: run.mode,
    trigger: run.trigger,
    status: run.status,
    actorId: run.actorId,
    minimumAgeHours: run.minimumAgeHours,
    batchSize: run.batchSize,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    failureCode: run.failureCode,
    lease:
      run.status === 'RUNNING'
        ? {
            heartbeatAt: run.heartbeatAt,
            expiresAt: run.leaseExpiresAt
          }
        : null,
    result: serializeResult(run),
    actor: serializeActor(run.actor)
  };
}

const storageCleanupRunActorInclude = {
  actor: {
    select: {
      id: true,
      name: true,
      email: true
    }
  }
};

module.exports = {
  serializeStorageCleanupRun,
  storageCleanupRunActorInclude
};
