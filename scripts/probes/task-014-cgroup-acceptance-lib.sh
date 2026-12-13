# TASK-014 cgroup acceptance harness library (root orchestration).
# Topology: machine/ = fixed 4-core (cpuset hard partition, not bandwidth) + 4GiB envelope
#   machine/stack  = measured product tree: server + export workers + render browsers (1GiB budget applies here)
#   machine/client = measurement driver + interactive browsers (user-side equivalent; recorded separately)
#   machine/external = deliberately external MySQL/Redis dependencies: fixed-machine CPU/memory
#     contention is retained, but their memory is measured separately and is not part of the 1GiB product budget.
CGM=/sys/fs/cgroup/task014-machine
CGS=$CGM/stack
CGC=$CGM/client
CGE=$CGM/external
SAMPLE_PID=""
MEASURE_USER=muser

cgroup_setup(){
  cgroup_teardown 2>/dev/null
  echo "+memory +cpu +cpuset" > /sys/fs/cgroup/cgroup.subtree_control 2>/dev/null || true
  mkdir -p $CGM
  echo "+memory +cpu +cpuset" > $CGM/cgroup.subtree_control
  echo "0-3" > $CGM/cpuset.cpus
  echo "0" > $CGM/cpuset.mems
  echo 4294967296 > $CGM/memory.max
  echo 0 > $CGM/memory.swap.max 2>/dev/null || true
  mkdir -p $CGS $CGC $CGE
  echo "envelope: cpuset=$(cat $CGM/cpuset.cpus.effective 2>/dev/null) memory.max=$(cat $CGM/memory.max) swap=$(cat $CGM/memory.swap.max 2>/dev/null)"
}

# Apply the production-shaped combined product budget before any measured service starts.
cgroup_set_stack_budget(){
  local bytes=$1
  echo "$bytes" > $CGS/memory.max
  echo 0 > $CGS/memory.swap.max 2>/dev/null || true
  echo "stack budget: memory.max=$(cat $CGS/memory.max) swap=$(cat $CGS/memory.swap.max 2>/dev/null)"
}

# Exec a command as the measurement user inside TARGET (stack|client).
# setpriv avoids PAM, so pam_systemd cannot migrate the process into a user slice.
cgroup_exec(){
  local target=$1; shift
  local cg=$CGM/$target
  bash -c "echo \$\$ > $cg/cgroup.procs && exec setpriv --reuid $MEASURE_USER --regid $MEASURE_USER --clear-groups $*" &
  echo $!
}

cgroup_sample_start(){
  ( while true; do
      ts=$(date +%s%N)
      scur=$(cat $CGS/memory.current 2>/dev/null || echo 0)
      speak=$(cat $CGS/memory.peak 2>/dev/null || echo 0)
      ccur=$(cat $CGC/memory.current 2>/dev/null || echo 0)
      ecur=$(cat $CGE/memory.current 2>/dev/null || echo 0)
      epeak=$(cat $CGE/memory.peak 2>/dev/null || echo 0)
      mcur=$(cat $CGM/memory.current 2>/dev/null || echo 0)
      # Keep the first seven columns stable for the orchestrators; append the
      # product-tree composition needed to distinguish anonymous memory from
      # reclaimable clean file cache in the acceptance report.
      sanon=$(awk '$1=="anon"{print $2}' $CGS/memory.stat 2>/dev/null || echo 0)
      sfile=$(awk '$1=="file"{print $2}' $CGS/memory.stat 2>/dev/null || echo 0)
      sinactive=$(awk '$1=="inactive_file"{print $2}' $CGS/memory.stat 2>/dev/null || echo 0)
      sdirty=$(awk '$1=="file_dirty"{print $2}' $CGS/memory.stat 2>/dev/null || echo 0)
      swriteback=$(awk '$1=="file_writeback"{print $2}' $CGS/memory.stat 2>/dev/null || echo 0)
      sshmem=$(awk '$1=="shmem"{print $2}' $CGS/memory.stat 2>/dev/null || echo 0)
      eanon=$(awk '$1=="anon"{print $2}' $CGE/memory.stat 2>/dev/null || echo 0)
      efile=$(awk '$1=="file"{print $2}' $CGE/memory.stat 2>/dev/null || echo 0)
      echo "$ts $scur $speak $ccur $ecur $epeak $mcur $sanon $sfile $sinactive $sdirty $swriteback $sshmem $eanon $efile" >> "$1"
      sleep 0.5
    done ) &
  SAMPLE_PID=$!
}

cgroup_sample_stop(){ [ -n "$SAMPLE_PID" ] && kill $SAMPLE_PID 2>/dev/null; SAMPLE_PID=""; }

cgroup_report(){
  echo "stack: current=$(cat $CGS/memory.current 2>/dev/null) peak=$(cat $CGS/memory.peak 2>/dev/null)"
  echo "client: current=$(cat $CGC/memory.current 2>/dev/null) peak=$(cat $CGC/memory.peak 2>/dev/null)"
  echo "external: current=$(cat $CGE/memory.current 2>/dev/null) peak=$(cat $CGE/memory.peak 2>/dev/null)"
  echo "machine: current=$(cat $CGM/memory.current 2>/dev/null) peak=$(cat $CGM/memory.peak 2>/dev/null)"
  echo "stack events: $(cat $CGS/memory.events 2>/dev/null | tr '\n' ' ')"
  echo "machine events: $(cat $CGM/memory.events 2>/dev/null | tr '\n' ' ')"
}

cgroup_teardown(){
  cgroup_sample_stop 2>/dev/null
  for cg in $CGS $CGC $CGE $CGM; do
    [ -d "$cg" ] || continue
    for p in $(cat $cg/cgroup.procs 2>/dev/null); do echo $p > /sys/fs/cgroup/cgroup.procs 2>/dev/null; done
    rmdir $cg 2>/dev/null
  done
}
