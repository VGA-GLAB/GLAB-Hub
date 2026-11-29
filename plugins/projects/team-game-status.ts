export interface TeamGameReadiness {
  state: 'preparing';
  reason: 'not_configured' | 'runner_unreachable' | 'auth_unavailable' | 'app_unregistered'
    | 'status_unavailable' | 'build_unconfirmed' | 'handoff_unavailable';
}
