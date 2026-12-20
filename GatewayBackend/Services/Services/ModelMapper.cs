using Repositories.IRepositories;
using Data.Models;
using Infrastructure.DTOs;
using Services.IServices;
using Infrastructure.Helpers;
using Infrastructure.IHelpers;
using System.Text.Json;
using Microsoft.Extensions.Logging;

namespace Services.Services
{
    public class ModelMapper : IModelMapper
    {
        private readonly IScaffoldGroupMetadataService _metadataService;
        private readonly IDescriptorRepository _descriptorRepository;
        private readonly ITagRepository _tagRepository;
        private readonly IUserAuthHelper _userAuthHelper;
        private readonly ILogger<ModelMapper> _logger;

        public ModelMapper(
            IScaffoldGroupMetadataService metadataService,
            IDescriptorRepository descriptorRepository,
            ITagRepository tagRepository,
            IUserAuthHelper userAuthHelper,
            ILogger<ModelMapper> logger)
        {
            _metadataService = metadataService;
            _descriptorRepository = descriptorRepository;
            _tagRepository = tagRepository;
            _userAuthHelper = userAuthHelper;
            _logger = logger;
        }

        public Role MapToRole(RoleToCreateDto dto)
        {
            var role = new Role
            {
                Name = dto.Name,

            };
            return role;
        }
        public User MapToUser(UserToCreateDto dto)
        {
            var user = new User
            {
                UserName = dto.Email,
                Email = dto.Email
            };
            // New accounts start caught up, so they don't get every older release note
            user.ReleaseNotesSeenAt = user.CreatedAt;

            return user;
        }

        public Publication MapToPublication(PublicationToCreateDto dto)
        {
            var publication = new Publication
            {
                Title = dto.Title,
                Authors = dto.Authors,
                Journal = dto.Journal,
                PublishedAt = dto.PublishedAt,
                Doi = dto.Doi,
                Citation = dto.Citation
            };

            return publication;
        }

        public async Task<ScaffoldGroup> MapToScaffoldGroup(ScaffoldGroupToCreateDto dto)
        {
            var scaffoldGroup = new ScaffoldGroup
            {
                Name = "",
                UploaderId = dto.UploaderId ?? null,
                IsSimulated = dto.IsSimulated,
                OriginalFileName = dto.OriginalFileName,
                Comments = "",
                InputGroup = MapToInputGroup(dto.InputGroup),
                Scaffolds = []
            };

            int replicateNumber = 1;  // Start from 1 or dynamically determine if loading an existing scaffold group

            foreach (var scaffoldDto in dto.Scaffolds)
            {
                var scaffold = await MapToScaffold(scaffoldDto, replicateNumber++);
                scaffoldGroup.Scaffolds.Add(scaffold);
            }

            foreach (var scaffold in scaffoldGroup.Scaffolds)
            {
                scaffold.ScaffoldGroup = scaffoldGroup;
            }

            scaffoldGroup.InputGroup.ScaffoldGroup = scaffoldGroup;

            var namedScaffoldGroup = _metadataService.SetScaffoldGroupNameAndComments(scaffoldGroup);

            return namedScaffoldGroup;
        }
        public async Task<Scaffold> MapToScaffold(ScaffoldToCreateDto dto, int replicateNumber)
        {
            // var tags = new List<ScaffoldTag>();
            // foreach (var st in dto.ScaffoldTags)
            // {
            //     tags.Add(await MapToScaffoldTag(st));  // Await immediately
            // }

            var globalDescriptors = new List<GlobalDescriptor>();
            foreach (var gd in dto.GlobalDescriptors)
            {
                var mapped = await MapToGlobalDescriptor(gd);
                if (mapped != null) globalDescriptors.Add(mapped);
            }

            var poreDescriptors = new List<PoreDescriptor>();
            foreach (var pd in dto.PoreDescriptors)
            {
                var mapped = await MapToPoreDescriptor(pd);
                if (mapped != null) poreDescriptors.Add(mapped);
            }

            var otherDescriptors = new List<OtherDescriptor>();
            foreach (var od in dto.OtherDescriptors)
            {
                var mapped = await MapToOtherDescriptor(od);
                if (mapped != null) otherDescriptors.Add(mapped);
            }

            return new Scaffold
            {
                ReplicateNumber = replicateNumber,
                Comments = dto.Comments,
                ScaffoldTags = [],
                GlobalDescriptors = globalDescriptors,
                PoreDescriptors = poreDescriptors,
                OtherDescriptors = otherDescriptors,
            };
        }

        public InputGroup MapToInputGroup(InputGroupToCreateDto dto)
        {
            var inputGroup = new InputGroup
            {
                ContainerShape = dto.ContainerShape,
                ContainerSize = dto.ContainerSize,
                ContainerDimensions = dto.ContainerDimensions,
                PackingConfiguration = _metadataService.ParsePackingConfiguration(dto.PackingConfiguration), // Map int to enum
                InterlinkingMechanism = dto.InterlinkingMechanism,
                ScaffoldOccupants = dto.ScaffoldOccupants,
                ImagingMethod = dto.ImagingMethod,
                ParticlePropertyGroups = dto.ParticlePropertyGroups.Select(ppg => MapToParticlePropertyGroup(ppg)).ToList(),
                SizeDistribution = dto.SizeDistribution
            };

            foreach (var particlePropertyGroup in inputGroup.ParticlePropertyGroups)
            {
                particlePropertyGroup.InputGroup = inputGroup;
            }

            return inputGroup;
        }
        public ParticlePropertyGroup MapToParticlePropertyGroup(ParticlePropertyGroupToCreateDto dto)
        {
            return new ParticlePropertyGroup
            {
                Shape = dto.Shape ?? "unknown",
                Stiffness = dto.Stiffness,
                Friction = dto.Friction,
                Dispersity = dto.Dispersity ?? "unknown",
                SizeDistributionType = dto.SizeDistributionType,
                MeanSize = dto.MeanSize,
                MedianSize = dto.MedianSize,
                MaxSize = dto.MaxSize,
                MinSize = dto.MinSize,
                StandardDeviationSize = dto.StandardDeviationSize,
                Proportion = dto.Proportion,
                Material = dto.Material,
                YoungsModulus = dto.YoungsModulus,
            };
        }

        public Tag MapToTag(TagToCreateDto dto)
        {
            return new Tag
            {
                Name = dto.Name,
            };
        }

        public Tag MapToTag(TagToSeedDto dto)
        {
            return new Tag
            {
                Name = dto.Name,
                ReferenceProperty = dto.ReferenceProperty,
                IsAutoGenerated = dto.IsAutoGenerated
            };
        }

        public async Task<ScaffoldTag> MapToScaffoldTag(ScaffoldTagToCreateDto dto)
        {
            try
            {
                Tag? tag = null;
                bool isAutoGenerated = true;  // Assume the tag is auto-generated
                bool isPrivate = false;  // Assume the tag is auto-generated, and therefore not private

                // Attempt to retrieve the tag by ID if provided
                if (dto.TagId.HasValue)
                {
                    tag = await _tagRepository.GetTagById(dto.TagId.Value);
                }

                // If no tag found by ID, try by name or create a new one
                if (tag == null && !string.IsNullOrEmpty(dto.Name))
                {
                    tag = await _tagRepository.GetTagByName(dto.Name);
                    if (tag == null)
                    {
                        if (String.IsNullOrEmpty(dto.ReferenceProperty) == true)
                        {
                            tag = new Tag { Name = dto.Name };
                        }
                        else
                        {
                            tag = new Tag { Name = dto.Name, ReferenceProperty = dto.ReferenceProperty };
                        }
                        isAutoGenerated = false;  // A new tag is created, so it's not auto-generated
                        isPrivate = true; // By default, keep custom tags as private to the uploader
                    }
                }

                // If no tag is available by now, throw error
                if (tag == null) throw new Exception("Error creating Tag");


                return new ScaffoldTag
                {
                    Tag = tag,
                    IsAutoGenerated = isAutoGenerated,
                    IsPrivate = isPrivate
                };
            }
            catch (Exception)
            {
                throw;
            }
        }
        public DescriptorType MapToDescriptorType(DescriptorTypeToCreateDto dto)
        {
            return new DescriptorType
            {
                Name = dto.Name,
                Label = dto.Label,
                TableLabel = dto.TableLabel,
                Category = dto.Category,
                SubCategory = dto.SubCategory,
                ImageUrl = dto.ImageUrl,
                Comments = dto.Comments,
                Unit = dto.Unit,
                DataType = dto.DataType,
                Description = dto.Description,
                PublicationId = dto.PublicationId
            };
        }

        public async Task<GlobalDescriptor?> MapToGlobalDescriptor(GlobalDescriptorToCreateDto dto)
        {
            var descriptorType = await _descriptorRepository.GetDescriptorByName(dto.Name);
            if (descriptorType == null)
            {
                _logger.LogWarning("Skipping unknown global descriptor '{Name}' — no matching DescriptorType in DB", dto.Name);
                return null;
            }

            var globalDescriptor = new GlobalDescriptor
            {
                DescriptorTypeId = descriptorType.Id,
                DescriptorType = descriptorType
            };

            switch (descriptorType.DataType.ToLower())
            {
                case "string":
                    globalDescriptor.ValueString = dto.Value.ToString();
                    break;
                case "int":
                    globalDescriptor.ValueInt = (int)dto.Value;
                    break;
                case "double":
                    globalDescriptor.ValueDouble = dto.Value;
                    break;
                default:
                    _logger.LogWarning("Unsupported DataType '{DataType}' for descriptor '{Name}' — skipping", descriptorType.DataType, dto.Name);
                    return null;
            }

            return globalDescriptor;
        }
        public async Task<PoreDescriptor?> MapToPoreDescriptor(PoreDescriptorToCreateDto dto)
        {
            var descriptorType = await _descriptorRepository.GetDescriptorByName(dto.Name);
            if (descriptorType == null)
            {
                _logger.LogWarning("Skipping unknown pore descriptor '{Name}' — no matching DescriptorType in DB", dto.Name);
                return null;
            }

            return new PoreDescriptor
            {
                DescriptorTypeId = descriptorType.Id,
                DescriptorType = descriptorType,
                Values = dto.Values
            };
        }
        public async Task<OtherDescriptor?> MapToOtherDescriptor(OtherDescriptorToCreateDto dto)
        {
            var descriptorType = await _descriptorRepository.GetDescriptorByName(dto.Name);
            if (descriptorType == null)
            {
                _logger.LogWarning("Skipping unknown other descriptor '{Name}' — no matching DescriptorType in DB", dto.Name);
                return null;
            }

            return new OtherDescriptor
            {
                DescriptorTypeId = descriptorType.Id,
                DescriptorType = descriptorType,
                Values = dto.Values
            };
        }

        public async Task<AuthenticatedUserDto> MapToAuthenticatedUserDto(User user, string token)
        {
            var roles = await _userAuthHelper.GetUserRoles(user);

            if (user.Email == null)
                throw new InvalidOperationException("User email cannot be null");

            return new AuthenticatedUserDto
            {
                Id = user.Id,
                Email = user.Email,
                AccessToken = token,
                Roles = roles
            };
        }

        public ScaffoldGroupBaseDto MapScaffoldGroupToDto(ScaffoldGroup scaffoldGroup, IEnumerable<Scaffold> scaffolds, IEnumerable<Image> images, IEnumerable<string> tags, string userId, bool isDetailed)
        {
            if (!isDetailed)
            {
                return MapToScaffoldGroupSummaryDto(scaffoldGroup, images, tags, userId);
            }
            else
            {
                var globalDescriptors = scaffolds.SelectMany(s => s.GlobalDescriptors);
                var poreDescriptors = scaffolds.SelectMany(s => s.PoreDescriptors);
                var otherDescriptors = scaffolds.SelectMany(s => s.OtherDescriptors);
                return MapToScaffoldGroupDetailedDto(scaffoldGroup, scaffolds, images, userId);
            }
        }

        public ScaffoldGroupSummaryDto MapToScaffoldGroupSummaryDto(ScaffoldGroup scaffoldGroup, IEnumerable<Image> images, IEnumerable<string> tags, string userId)
        {
            // var tags = scaffoldGroup.Scaffolds?
            //         .SelectMany(s => s.ScaffoldTags)
            //         .Where(st => (st.IsAutoGenerated && !st.IsPrivate) || (scaffoldGroup.UploaderId == userId))
            //         .Select(st => st.Tag.Name)
            //         .Distinct()
            //         .ToList() ?? [];

            var particles = scaffoldGroup.InputGroup?.ParticlePropertyGroups
                    .Select(ppg => MapToScaffoldPropertyGroupBase(ppg))
                    .ToList();

            var imagesToReturn = images.Select(MapImageToDto).ToList();

            return new ScaffoldGroupSummaryDto
            {
                Id = scaffoldGroup.Id,
                Name = scaffoldGroup.Name,
                Comments = scaffoldGroup.Comments,
                CreatedAt = scaffoldGroup.CreatedAt,
                IsPublic = scaffoldGroup.IsPublic,
                IsSimulated = scaffoldGroup.IsSimulated,
                Tags = tags,
                NumReplicates = scaffoldGroup.Scaffolds?.Count ?? 0,
                ScaffoldIds = scaffoldGroup.Scaffolds?.Select(s => s.Id).ToList() ?? [],
                ScaffoldIdsWithDomains = scaffoldGroup.Scaffolds?
                    .Where(s => s.Domains != null && s.Domains.Any())
                    .Select(s => s.Id)
                    .ToList() ?? [],
                Images = imagesToReturn,
                Inputs = new InputGroupBaseDto
                {
                    ContainerShape = scaffoldGroup.InputGroup?.ContainerShape,
                    ContainerSize = scaffoldGroup.InputGroup?.ContainerSize,
                    ContainerDimensions = scaffoldGroup.InputGroup?.ContainerDimensions,
                    PackingConfiguration = scaffoldGroup.InputGroup?.PackingConfiguration != null
                        ? scaffoldGroup.InputGroup.PackingConfiguration.ToString()
                        : "unknown",
                    InterlinkingMechanism = scaffoldGroup.InputGroup?.InterlinkingMechanism,
                    ScaffoldOccupants = scaffoldGroup.InputGroup?.ScaffoldOccupants,
                    ImagingMethod = scaffoldGroup.InputGroup?.ImagingMethod,
                    Particles = particles ?? [],
                    SizeDistribution = scaffoldGroup.InputGroup?.SizeDistribution
                },
            };
        }

        public ScaffoldGroupDetailedDto MapToScaffoldGroupDetailedDto(ScaffoldGroup scaffoldGroup, IEnumerable<Scaffold> scaffolds, IEnumerable<Image> images, string userId)
        {
            var tags = scaffoldGroup.Scaffolds?
                    .SelectMany(s => s.ScaffoldTags)
                    .Where(st => (st.IsAutoGenerated && !st.IsPrivate) || (scaffoldGroup.UploaderId == userId))
                    .Select(st => st.Tag.Name)
                    .Distinct()
                    .ToList() ?? [];

            var particles = scaffoldGroup.InputGroup?.ParticlePropertyGroups
                    .Select(ppg => MapToScaffoldPropertyGroupBase(ppg))
                    .ToList();

            var imagesToReturn = images.Select(MapImageToDto).ToList();

            // Group descriptors by ScaffoldId
            // var globalDescriptorGroups = globalDescriptors.GroupBy(gd => gd.ScaffoldId);
            // var poreDescriptorGroups = poreDescriptors.GroupBy(pd => pd.ScaffoldId);
            // var otherDescriptorGroups = otherDescriptors.GroupBy(od => od.ScaffoldId);


            // var scaffoldDtos = scaffoldGroup.Scaffolds?.Select(scaffold => new ScaffoldBaseDto
            // {
            //     GlobalDescriptors = globalDescriptorGroups.FirstOrDefault(g => g.Key == scaffold.Id)?.Select(gd => MapGlobalDescriptorToDto(gd)).ToList() ?? [],
            //     PoreDescriptors = poreDescriptorGroups.FirstOrDefault(p => p.Key == scaffold.Id)?.Select(pd => MapPoreDescriptorToDto(pd)).ToList() ?? [],
            //     OtherDescriptors = otherDescriptorGroups.FirstOrDefault(o => o.Key == scaffold.Id)?.Select(od => MapOtherDescriptorToDto(od)).ToList() ?? [],
            // }).ToList();

            var scaffoldDtos = scaffolds.Select(scaffold => new ScaffoldBaseDto
            {
                Id = scaffold.Id,
                ReplicateNumber = scaffold.ReplicateNumber,
                GlobalDescriptors = scaffold.GlobalDescriptors.Select(MapGlobalDescriptorToDto).ToList(),
                PoreDescriptors = scaffold.PoreDescriptors.Select(MapPoreDescriptorToDto).ToList(),
                OtherDescriptors = scaffold.OtherDescriptors.Select(MapOtherDescriptorToDto).ToList(),
            }).ToList();


            // var globalDescriptorDtos = globalDescriptors.Select(gd => MapGlobalDescriptorToDto(gd)).ToList();
            // var poreDescriptorDtos = poreDescriptors.Select(pd => MapPoreDescriptorToDto(pd)).ToList();
            // var otherDescriptorDtos = otherDescriptors.Select(od => MapOtherDescriptorToDto(od)).ToList();

            return new ScaffoldGroupDetailedDto
            {
                Id = scaffoldGroup.Id,
                Name = scaffoldGroup.Name,
                CreatedAt = scaffoldGroup.CreatedAt,
                IsPublic = scaffoldGroup.IsPublic,
                IsSimulated = scaffoldGroup.IsSimulated,
                Tags = tags,
                NumReplicates = scaffoldGroup.Scaffolds?.Count ?? 0,
                Comments = scaffoldGroup.Comments,
                Images = imagesToReturn,
                ScaffoldIds = scaffoldGroup.Scaffolds?.Select(s => s.Id).ToList() ?? [],
                ScaffoldIdsWithDomains = scaffoldGroup.Scaffolds?
                    .Where(s => s.Domains != null && s.Domains.Any())
                    .Select(s => s.Id)
                    .ToList() ?? [],
                Inputs = new InputGroupBaseDto
                {
                    ContainerShape = scaffoldGroup.InputGroup?.ContainerShape,
                    ContainerSize = scaffoldGroup.InputGroup?.ContainerSize,
                    ContainerDimensions = scaffoldGroup.InputGroup?.ContainerDimensions,
                    PackingConfiguration = scaffoldGroup.InputGroup?.PackingConfiguration != null
                        ? scaffoldGroup.InputGroup.PackingConfiguration.ToString()
                        : "unknown",
                    InterlinkingMechanism = scaffoldGroup.InputGroup?.InterlinkingMechanism,
                    ScaffoldOccupants = scaffoldGroup.InputGroup?.ScaffoldOccupants,
                    ImagingMethod = scaffoldGroup.InputGroup?.ImagingMethod,
                    Particles = particles ?? [],
                    SizeDistribution = scaffoldGroup.InputGroup?.SizeDistribution
                },
                Scaffolds = scaffoldDtos,
            };
        }

        public ParticlePropertyBaseDto MapToScaffoldPropertyGroupBase(ParticlePropertyGroup particlePropertyGroup)
        {
            return new ParticlePropertyBaseDto
            {
                Shape = particlePropertyGroup?.Shape,
                Stiffness = particlePropertyGroup?.Stiffness,
                Dispersity = particlePropertyGroup!.Dispersity,
                SizeDistributionType = particlePropertyGroup?.SizeDistributionType,
                MeanSize = particlePropertyGroup!.MeanSize,
                StandardDeviationSize = particlePropertyGroup?.StandardDeviationSize,
                Proportion = particlePropertyGroup?.Proportion,
                Material = particlePropertyGroup?.Material,
                YoungsModulus = particlePropertyGroup?.YoungsModulus
            };
        }

        public ImageToShowDto MapImageToDto(Image image)
        {
            return new ImageToShowDto
            {
                Id = image.Id,
                ScaffoldId = image.ScaffoldId,
                Url = image.Url,
                PublicId = image.PublicId,
                IsThumbnail = image.IsThumbnail,
                Category = image.Category.ToString()
            };
        }

        public DescriptorDto MapGlobalDescriptorToDto(GlobalDescriptor global)
        {
            return new DescriptorDto
            {
                DescriptorTypeId = global.DescriptorTypeId,
                Name = global.DescriptorType?.Name ?? "N/A",
                Label = global.DescriptorType?.Label ?? "N/A",
                TableLabel = global.DescriptorType?.TableLabel ?? "N/A",
                Unit = global.DescriptorType?.Unit ?? "N/A",
                Values = global.ValueString ?? global.ValueInt?.ToString() ?? global.ValueDouble?.ToString() ?? "N/A"
            };
        }

        public DescriptorDto MapPoreDescriptorToDto(PoreDescriptor pore)
        {
            return new DescriptorDto
            {
                DescriptorTypeId = pore.DescriptorTypeId,
                Name = pore.DescriptorType?.Name ?? "N/A",
                Label = pore.DescriptorType?.Label ?? "N/A",
                TableLabel = pore.DescriptorType?.TableLabel ?? "N/A",
                Unit = pore.DescriptorType?.Unit ?? "N/A",
                Values = ParsingMethods.JsonDocumentToString(pore.Values)
            };
        }

        public DescriptorDto MapOtherDescriptorToDto(OtherDescriptor other)
        {
            return new DescriptorDto
            {
                DescriptorTypeId = other.DescriptorTypeId,
                Name = other.DescriptorType?.Name ?? "N/A",
                Label = other.DescriptorType?.Label ?? "N/A",
                TableLabel = other.DescriptorType?.TableLabel ?? "N/A",
                Unit = other.DescriptorType?.Unit ?? "N/A",
                Values = ParsingMethods.JsonDocumentToString(other.Values)
            };
        }

        public TagForFilterDto MapTagToDto(Tag tag)
        {
            return new TagForFilterDto
            {
                Id = tag.Id,
                Name = tag.Name,
                ReferenceProperty = tag.ReferenceProperty
            };
        }

        public DescriptorTypeDto MapDescriptorTypeToDto(DescriptorType descriptorType)
        {
            return new DescriptorTypeDto
            {
                Id = descriptorType.Id,
                Name = descriptorType.Name,
                TableLabel = descriptorType.TableLabel,
                Label = descriptorType.Label,
                Category = descriptorType.Category,
                SubCategory = descriptorType.SubCategory,
                Unit = descriptorType.Unit,
                DataType = descriptorType.DataType,
                Publication = descriptorType.PublicationId != null ? (descriptorType.Publication?.Journal + ", doi: " + descriptorType.Publication?.Doi) : null,
                Description = descriptorType.Description,
                ImageUrl = descriptorType.ImageUrl,
            };
        }

        public Image MapToImage(ImageForCreationDto imageToCreate, string uploaderId)
        {
            return new Image
            {
                Url = imageToCreate.Url,
                IsThumbnail = true,
                ScaffoldGroupId = imageToCreate.ScaffoldGroupId,
                ScaffoldId = imageToCreate.ScaffoldId,
                UploaderId = uploaderId,
                PublicId = imageToCreate.PublicId,
            };
        }

        // private string JsonDocumentToString(JsonDocument jsonDocument)
        // {
        //     if (jsonDocument == null)
        //         return "N/A";

        //     try
        //     {
        //         // Assuming the JsonDocument contains an array of doubles
        //         // Extract the array from the JsonDocument
        //         var doubles = jsonDocument.RootElement.EnumerateArray()
        //                             .Select(element => element.GetDouble())
        //                             .ToList();

        //         // Convert the list of doubles to a comma-separated string
        //         return string.Join(", ", doubles);
        //     }
        //     catch
        //     {
        //         return "N/A";
        //     }
        // }

        public Job MapToJob(JobSubmissionDto dto)
        {
            return new Job
            {
                Id = dto.JobId ?? Guid.NewGuid(),
                CreatorId = dto.CreatorId,
                SubmittedAt = DateTime.UtcNow
            };
        }

        public Job MapToJob(CoreJobDto core)
        {
            var job = new Job
            {
                Id = TryParseGuid(core.JobId) ? Guid.Parse(core.JobId!) : Guid.NewGuid(),
                CoreJobId = core.Id,
                Status = (JobStatus)core.Status,  // ensure enum alignment or map appropriately
                SubmittedAt = core.SubmittedAt,
                CompletedAt = core.CompletedAt,
                ErrorMessage = core.ErrorMessage,
                RetryCount = core.RetryCount
                // fill other gateway properties as needed (CreatorId, LovamapCoreVersion, etc.)
            };

            return job;
        }

        public CoreJobDto MapToCoreJobDto(Job job)
        {
            var coreJobDto = new CoreJobDto
            {
                Id = job.CoreJobId ?? 0,
                JobId = job.Id.ToString(),
                Status = (int)job.Status,  // ensure enum alignment or map appropriately
                SubmittedAt = job.SubmittedAt,
                CompletedAt = job.CompletedAt,
                ErrorMessage = job.ErrorMessage,
                RetryCount = job.RetryCount
                // fill other core properties as needed
            };

            return coreJobDto;
        }

        public JobToReturnDto MapToJobToReturnDto(Job job)
        {
            var coreJobDto = new JobToReturnDto
            {
                Id = job.Id.ToString(),
                Status = job.Status.ToString(),  // ensure enum alignment or map appropriately
                SubmittedAt = job.SubmittedAt,
                CompletedAt = job.CompletedAt,
                ErrorMessage = job.ErrorMessage,
                HasResults = job.Status == JobStatus.Completed && (job.ResultFilePath != null || job.ResultHash != null),
                JobType = job.JobType.ToString(),
                SourceJobId = job.SourceJobId,
                ScaffoldGroupId = job.Scaffold?.ScaffoldGroupId,
                ScaffoldId = job.ScaffoldId,
                CreatorId = job.CreatorId,
                CreatorEmail = job.Creator?.Email,
                SegmentationParams = job.SegmentationParams,
                FileName = job.InputFileName,
                SegmentationMethod = job.JobType == JobType.ParticleSegmentation
                    ? job.SegmentationMethod ?? SegmentationMethods.Gong : null,
                MonolayerMethod = job.JobType != JobType.MonolayerAnalysis ? null
                    : job.SegmentationParams?.RootElement.TryGetProperty("method", out var method) == true
                        ? method.GetString() : MonolayerMethods.Cellpose,
                ObjectCount = job.ObjectCount,
                Warnings = job.Warnings,
                Coverage = job.Coverage,
                Purity = job.Purity,
                BiomatchaVersion = job.BiomatchaVersion,
                BiomatchaCodeVersion = job.BiomatchaCodeVersion,
                CancelRequested = job.CancelRequestedAt != null
            };

            return coreJobDto;
        }

        public PublicationDatasetDescriptorRule MapToPublicationDatasetDescriptorRule(PublicationDatasetDescriptorRuleDto descriptorRuleDto, int datasetId)
        {
            var descriptorRule = new PublicationDatasetDescriptorRule
            {
                PublicationDatasetId = datasetId,
                DescriptorTypeId = descriptorRuleDto.DescriptorTypeId,
                JobMode = descriptorRuleDto.JobMode,
                JobId = descriptorRuleDto.JobId
            };
            return descriptorRule;
        }
        
        public PublicationDatasetDto MapToPublicationDatasetDto(PublicationDataset dataset)
		{
            var dto = new PublicationDatasetDto
            {
                Id = dataset.Id,
                PublicationId = dataset.PublicationId,
                Name = dataset.Name,
                ScaffoldCount = dataset.PublicationDatasetScaffolds.Count,
                RuleCount = dataset.PublicationDatasetDescriptorRules?.Count ?? 0
            };
            return dto;
		}

        private bool TryParseGuid(string? s) => !string.IsNullOrEmpty(s) && Guid.TryParse(s, out _);
    }
}
