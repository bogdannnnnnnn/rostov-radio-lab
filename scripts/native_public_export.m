function native_public_export(roles)
% Run from the source lab root; all outputs go to an explicit temporary dir.
% Call: addpath('rostov-radio-lab/scripts'); native_public_export("C")
if nargin==0, roles=["A","B","C"]; end
out=getenv('LAB3_NATIVE_EXPORT_DIR');
assert(~isempty(out),'Set LAB3_NATIVE_EXPORT_DIR to a scratch directory.');
if ~isfolder(out), mkdir(out); end
addCustomTerrain('lab3_public_srtm','results/maps/terrain/N47E039.dt2');
for role=string(roles)
    input=fullfile('results','rev4','calibrated',role);
    folder=fullfile(out,role); if ~isfolder(folder), mkdir(folder); end
    data=readtable(fullfile(input,'tx.csv'));
    calib=readtable(fullfile(input,'calibration.csv'));
    assert(height(data)==57 && all(abs(calib.Closure_dB)<.1));
    d=lab3_map_district(role);
    [a,e]=meshgrid(-180:180,-90:90);
    ant=phased.CustomAntennaElement('AzimuthAngles',-180:180, ...
        'ElevationAngles',-90:90,'MagnitudePattern',sector_gain(a,-e,0,0), ...
        'PhasePattern',zeros(size(a)));
    tx=txsite('Name',"Calibrated sector "+string(data.Sector'), ...
        'Latitude',data.Latitude','Longitude',data.Longitude','AntennaHeight',d.HBS, ...
        'AntennaAngle',[90-data.Bearing_deg';data.Elevation_deg'], ...
        'TransmitterFrequency',data.Frequency_Hz','TransmitterPower',data.Power_W','Antenna',ant);
    assert(isequal([tx.Latitude]',data.Latitude) && isequal([tx.TransmitterPower]',data.Power_W));
    for action=["coverage-ci","sinr-ci","coverage-lr","sinr-lr"]
        m=jsondecode(fileread(fullfile(input,action+".json")));
        assert(m.resolution_m==200 && m.max_range_m_per_site==1000);
        assert(abs(m.frequency_Hz-data.Frequency_Hz(1))<.1);
        if endsWith(action,"lr"), pm=propagationModel('longley-rice');
        else, pm=propagationModel('close-in','ReferenceDistance',9.79431265, ...
                'PathLossExponent',3.908,'Sigma',realmin);
        end
        args={'Map','lab3_public_srtm','MaxRange',m.max_range_m_per_site, ...
            'Resolution',m.resolution_m,'ReceiverAntennaHeight',m.RxAGL_m, ...
            'ReceiverGain',m.RxGainNet_dB};
        if startsWith(action,"coverage")
            pd=coverage(tx,pm,args{:},'SignalStrengths',m.power_bins_dBm(:)');
        else
            pd=sinr(tx,pm,args{:},'ReceiverNoisePower',m.RxNoise_dBm, ...
                'ColorLimits',m.sinr_color_limits_dB(:)');
        end
        t=pd.Data;
        assert(istable(t)&&all(ismember({'Latitude','Longitude'},t.Properties.VariableNames)));
        assert(width(t)==3,'Unexpected propagationData schema');
        fprintf('%s %s: %d rows; columns %s\n',role,action,height(t), ...
            strjoin(t.Properties.VariableNames,','));
        writetable(t,fullfile(folder,action+".csv"));
        m.engine=version; m.data_columns=t.Properties.VariableNames; m.sample_count=height(t);
        fid=fopen(fullfile(folder,action+".json"),'w');
        fprintf(fid,'%s\n',jsonencode(m,'PrettyPrint',true)); fclose(fid);
    end
end
end
