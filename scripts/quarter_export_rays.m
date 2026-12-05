function quarter_export_rays(repeat)
%QUARTER_EXPORT_RAYS Export saved geographic MATLAB ray objects, optionally replay once.
% Run from the source lab root: addpath('rostov-radio-lab/scripts'); quarter_export_rays(true)
if nargin<1, repeat=true; end
base='rostov-radio-lab/public/data/quarter';
mat='results/maps/C/rays_sample.mat'; frozen='results/maps/C/raytracing_block.csv';
osm='geo/rostov_block.osm'; publicCsv=fullfile(base,'raytracing_block.csv');
publicOsm=fullfile(base,'rostov_block.osm'); quarter=fullfile(base,'quarter.json');
out=fullfile(base,'rays.json');
s=load(mat); t=readtable(frozen); u=readtable(publicCsv);
assert(isequaln(t,u)&&height(t)==81&&nnz(t.RayCount==0)==7);
assert(strcmp(sha(osm),sha(publicOsm)),'Actual frozen OSM differs from public copy');
q=jsondecode(fileread(quarter)); origin=q.origin(:)';
assert(max(abs(s.c-origin))<1e-10);
assert(strcmpi(s.tx.CoordinateSystem,'geographic')&&strcmpi(s.tx.Antenna,'isotropic'));
assert(s.tx.AntennaHeight==25&&s.tx.TransmitterFrequency==3.5e9);
L=lab3_role('C'); assert(abs(s.tx.TransmitterPower-10^((L.pBS-L.lossBS-30)/10))<1e-8);
if isfield(s,'rx'), rx=s.rx; else, rx=s.sampleRx; end
assert(rx.AntennaHeight==1.5&&strcmpi(rx.Antenna,'isotropic'));
idx=find(abs(t.Latitude-rx.Latitude)<1e-10 & abs(t.Longitude-rx.Longitude)<1e-10);
assert(isscalar(idx)&&numel(s.sampleRays)==t.RayCount(idx),'Saved sample does not match frozen RX');
paths=extract(s.sampleRays,origin,[s.tx.Latitude s.tx.Longitude],[rx.Latitude rx.Longitude]);
sample=receiver(t,idx,paths);
p=struct('matlab',version,'sourceMat',mat,'sourceMatSha256',sha(mat), ...
    'frozenCsv',frozen,'frozenCsvSha256',sha(frozen),'publicCsvSha256',sha(publicCsv), ...
    'sourceOsm',osm,'sourceOsmSha256',sha(osm),'quarterJsonSha256',sha(quarter), ...
    'sampleIndex',idx-1,'sampleNumPaths',numel(paths),'nativeCoordinateSystem',"Geographic", ...
    'heightReference',"Native comm.Ray geographic third coordinate in metres, relative to reference ellipsoid; unchanged. Terrain=none yields nominal ground zero here.", ...
    'horizontalProjection',"Same equirectangular local metres as quarter.json, 111320 m/degree and cos(origin latitude)", ...
    'txHeightAglM',s.tx.AntennaHeight,'rxHeightAglM',rx.AntennaHeight, ...
    'txPowerW',s.tx.TransmitterPower,'frequencyHz',s.tx.TransmitterFrequency, ...
    'method',"SBR",'maxNumReflections',2,'maxNumDiffractions',1,'terrain',"none", ...
    'antennas',"isotropic Tx/Rx",'repeatStatus',"not attempted");
payload=struct('version',1,'scope',"frozen-sample-only",'origin',origin);
payload.receivers={sample}; payload.provenance=p;
writeJson(out,payload);
fprintf('Frozen sample RX index %d (%0.12f, %0.12f): %d real objects exported.\n', ...
    sample.index,sample.lat,sample.lon,numel(paths));
if ~repeat, return; end
try
    % Identical raytrace setup to lab3_maps.m / the frozen native C run.
    % Basemap is never opened externally, read or copied into the export.
    v=siteviewer('Name','LAB3_QUARTER_EXPORT_ONLY','Buildings',osm,'Basemap','darkwater','Terrain','none');
    stop=onCleanup(@()close(v)); %#ok<NASGU>
    pm=propagationModel('raytracing','Method','sbr','MaxNumReflections',2,'MaxNumDiffractions',1);
    receivers=cell(height(t),1); counts=zeros(height(t),1); comparison=[];
    for k=1:height(t)
        % Restore the exact native meshgrid positions, not the slightly
        % rounded decimal coordinates returned by writetable.
        n=nodesPosition(q.bounds,k,t);
        r=rxsite('Latitude',n(1),'Longitude',n(2),'AntennaHeight',rx.AntennaHeight);
        rpaths=raytrace(s.tx,r,pm,'Map',v);
        counts(k)=numel(rpaths{1});
        fresh=extract(rpaths{1},origin,[s.tx.Latitude s.tx.Longitude],n);
        receivers{k}=receiver(t,k,fresh);
        if k==idx, comparison=compare(paths,fresh); end
        fprintf('Repeat RX %d/%d: observed %d expected %d.\n',k,height(t),counts(k),t.RayCount(k));
    end
    wrong=find(counts~=t.RayCount);
    p.repeatReceiverCounts=counts';
    p.repeatCountMismatchIndices=wrong'-1;
    p.sampleReplayComparison=comparison;
    if isempty(wrong)&&comparison.same
        % Use the saved object paths themselves for this one receiver.
        receivers{idx}=sample;
        payload.scope="all-81-replayed-counts-and-frozen-sample-verified";
        payload.receivers=receivers;
        p.repeatStatus="all 81 counts match upstream; saved sample geometry/loss/delay independently matched";
    else
        p.repeatStatus="replay differs; only frozen saved sample published";
    end
catch err
    fprintf('Replay failed: %s\n',err.message);
    p.repeatStatus="replay error; only frozen saved sample published";
    p.repeatErrorIdentifier=string(err.identifier);
end
payload.provenance=p; writeJson(out,payload);
fprintf('Final scope: %s; %d receivers.\n',payload.scope,numel(payload.receivers));
end

function n=nodesPosition(bounds,k,t)
lat=linspace(bounds(1),bounds(3),9);
lon=linspace(bounds(2),bounds(4),9);
[i,j]=ind2sub([9 9],k);
n=[lat(j) lon(i)];
assert(max(abs(n-[t.Latitude(k) t.Longitude(k)]))<1e-10);
end

function x=receiver(t,k,paths)
x=struct('index',k-1,'lat',t.Latitude(k),'lon',t.Longitude(k));
x.paths=paths;
end

function records=extract(rays,c,tx,rx)
records=cell(numel(rays),1);
for k=1:numel(rays)
    r=rays(k);
    assert(strcmpi(r.CoordinateSystem,'geographic')&&strcmpi(r.PathSpecification,'locations'));
    assert(r.Frequency==3.5e9&&isfinite(r.PathLoss)&&isfinite(r.PropagationDelay)&&r.PropagationDelay>0);
    a=r.TransmitterLocation(:)'; b=r.ReceiverLocation(:)';
    assert(max(abs(a(1:2)-tx))<1e-9&&max(abs(b(1:2)-rx))<1e-9);
    types=cell(r.NumInteractions,1); xyz=zeros(r.NumInteractions+2,3);
    xyz(1,:)=a; xyz(end,:)=b;
    for j=1:r.NumInteractions
        xyz(j+1,:)=r.Interactions(j).Location(:)';
        types{j}=r.Interactions(j).Type;
    end
    assert(all(isfinite(xyz(:))));
    xyz=[(xyz(:,2)-c(2))*111320*cosd(c(1)),(xyz(:,1)-c(1))*111320,xyz(:,3)];
    rec=struct('vertices',xyz,'pathLossDb',r.PathLoss,'delayS',r.PropagationDelay);
    rec.interactionTypes=types;
    records{k}=rec;
end
end

function p=compare(old,new)
p=struct('same',false,'matched',0,'maxVertexDifferenceM',0,'maxLossDifferenceDb',0,'maxDelayDifferenceS',0);
if numel(old)~=numel(new), return; end
used=false(size(new));
for i=1:numel(old)
    a=old{i}; matched=false;
    for j=1:numel(new)
        b=new{j};
        if used(j)||~isequal(a.interactionTypes,b.interactionTypes), continue; end
        v=max(abs(a.vertices(:)-b.vertices(:)));
        loss=abs(a.pathLossDb-b.pathLossDb); delay=abs(a.delayS-b.delayS);
        if v>1e-3||loss>1e-4||delay>1e-11, continue; end
        p.matched=p.matched+1; used(j)=true; matched=true;
        p.maxVertexDifferenceM=max(p.maxVertexDifferenceM,v);
        p.maxLossDifferenceDb=max(p.maxLossDifferenceDb,loss);
        p.maxDelayDifferenceS=max(p.maxDelayDifferenceS,delay);
        break;
    end
    if ~matched, return; end
end
p.same=true;
end

function writeJson(out,payload)
fid=fopen(out,'w'); assert(fid>=0,'Could not open public rays output');
closeFile=onCleanup(@()fclose(fid)); %#ok<NASGU>
fprintf(fid,'%s\n',jsonencode(payload));
end

function h=sha(path)
fid=fopen(path,'rb'); closeFile=onCleanup(@()fclose(fid)); %#ok<NASGU>
md=java.security.MessageDigest.getInstance('SHA-256'); md.update(fread(fid,inf,'*uint8'));
h=lower(reshape(dec2hex(typecast(md.digest(),'uint8'),2).',1,[]));
end
